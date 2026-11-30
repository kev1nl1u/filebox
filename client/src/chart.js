import { h, icon } from './dom.js'
import { clock, clockS } from './format.js'

// The last hour as a line in the skin's ink. The newest sample is the pen tip;
// whatever crosses `hot` is re-inked in the danger colour. Charts that share a
// Cursor read the same instant, so small multiples line up under one finger.
const NS = 'http://www.w3.org/2000/svg'
const WINDOW = 60 * 60 * 1000

function svg(tag, attrs) {
  const el = document.createElementNS(NS, tag)
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  return el
}

export class Cursor {
  constructor() {
    this.t = null
    this.subs = new Set()
  }

  set(t) {
    if (t === this.t) return
    this.t = t
    this.subs.forEach((fn) => fn(t))
  }

  on(fn) {
    this.subs.add(fn)
    return () => this.subs.delete(fn)
  }
}

function nearest(ts, t) {
  let lo = 0
  let hi = ts.length - 1
  if (hi < 0) return -1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ts[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo > 0 && t - ts[lo - 1] < ts[lo] - t ? lo - 1 : lo
}

// Byte rates scale in powers of two, so the top line reads "512 kB/s", never "488,3".
export const ceilBytes = (v, floor) => 2 ** Math.ceil(Math.log2(Math.max(v, floor, 1)))

let uid = 0

export class TimeChart {
  // series: [{ key, side: 'up' | 'down', name }]; scale(visibleMax) -> top value;
  // label: text; ic: icon name for the margin; value(i | null) -> text or nodes for the header;
  // tick(top) -> scale label; hot: threshold or null; table: { cols: [{ key, label, fmt, peak }] }
  constructor({ label, ic, height = 66, series, scale, value, tick, hot = null, hotLabel = null, cursor, axis = true, axisOwner = false, table = null, describe }) {
    // The plot's height comes from CSS (taller on wide screens); `height` only picks the size class.
    Object.assign(this, { series, scale, valueOf: value, tick, hotOf: typeof hot === 'function' ? hot : () => hot, cursor, describe })
    this.big = height > 66
    this.h = height
    this.hotLabel = hotLabel
    this.id = `tc${++uid}`
    this.mirrored = series.some((s) => s.side === 'down')
    this.data = null
    this.top = 1
    this.w = 0

    this.valueEl = h('span.tc-v')
    this.plot = h('div.tc-plot', { tabIndex: 0, role: 'img' })
    this.svg = svg('svg', { class: 'tc-svg', 'aria-hidden': 'true' })
    this.grid = svg('g', { class: 'tc-grid' })
    this.marks = svg('g')
    this.hotMarks = svg('g', { 'clip-path': `url(#${this.id}-hot)` })
    this.clip = svg('rect', { x: 0, y: 0, width: 0, height: 0 })
    const defs = svg('defs')
    const cp = svg('clipPath', { id: `${this.id}-hot` })
    cp.append(this.clip)
    defs.append(cp)
    this.curLine = svg('line', { class: 'tc-cursor', y1: 0, visibility: 'hidden' })
    // The limit the red ink starts at, so the red says what it crossed.
    this.limit = svg('line', { class: 'tc-limit', x1: 0, visibility: 'hidden' })
    this.curDots = svg('g', { class: 'tc-dots' })
    this.tips = svg('g', { class: 'tc-tips' })
    this.svg.append(defs, this.grid, this.limit, this.marks, this.hotMarks, this.curLine, this.curDots, this.tips)
    this.topLabel = h('span.tc-s.top')
    this.limitLabel = h('span.tc-lim', { hidden: true })
    this.bottomLabel = this.mirrored ? h('span.tc-s.bottom') : null
    this.plot.append(this.svg, this.topLabel, this.limitLabel,
      ...(this.mirrored ? [this.bottomLabel, ...series.map((s) => h(`span.tc-n.${s.side}`, null, s.name))] : []))
    // A stack of charts shares one axis, drawn by the chart that owns it.
    this.axis = axis instanceof Axis ? axis : axis ? new Axis() : null
    this.ownsAxis = axis === true || axisOwner
    this.el = h(`figure.tc${this.mirrored ? '.mirrored' : ''}${this.big ? '.big' : ''}`, null,
      h('figcaption.tc-hd', null, ic ? h('span.tc-ic', null, icon(ic)) : null, h('span.tc-l', null, label), this.valueEl),
      this.plot, axis === true ? this.axis.el : null,
      table ? this.tableTwin(label, table) : null)

    this.paths = series.map((s) => {
      const area = svg('path', { class: 'tc-area' })
      const line = svg('path', { class: 'tc-line' })
      const hotLine = svg('path', { class: 'tc-line tc-hot' })
      this.marks.append(area, line)
      this.hotMarks.append(hotLine)
      const tip = svg('circle', { class: 'tc-tip', r: 4 })
      this.tips.append(tip)
      return { s, area, line, hotLine, tip }
    })

    this.bindPointer()
    this.offCursor = cursor?.on(() => this.drawCursor())
    this.ro = new ResizeObserver(() => {
      const w = Math.round(this.plot.clientWidth)
      const hh = Math.round(this.plot.clientHeight) || this.h
      if (w && (w !== this.w || hh !== this.h)) {
        this.w = w
        this.h = hh
        this.draw()
      }
    })
    this.ro.observe(this.plot)
  }

  update(data) {
    this.data = data
    this.draw()
    if (this.tableOpen) this.fillTable()
  }

  x(t) {
    return this.w * (1 - (this.data.now - t) / WINDOW)
  }

  y(v, side) {
    const H = this.h
    const pad = 3
    const f = Math.min(1, Math.max(0, v / this.top))
    if (!this.mirrored) return H - 1 - f * (H - 1 - pad)
    const mid = H / 2
    return side === 'down' ? mid + f * (mid - pad) : mid - f * (mid - pad)
  }

  draw() {
    const d = this.data
    if (!d || !this.w) return this.drawValue()
    const W = this.w
    const H = this.h
    this.svg.setAttribute('width', W)
    this.svg.setAttribute('height', H)
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
    this.curLine.setAttribute('y2', H)
    const ts = d.t
    const from = nearest(ts, d.now - WINDOW)
    const first = from >= 0 && ts[from] < d.now - WINDOW ? from + 1 : Math.max(0, from)

    let peak = 0
    for (const s of this.series) for (let i = first; i < ts.length; i++) peak = Math.max(peak, d[s.key][i] ?? 0)
    this.top = this.scale(peak)
    const hot = this.hotOf()

    // One point per two pixels, keeping each bucket's highest value: spikes survive.
    const step = 2
    for (const p of this.paths) {
      const vals = d[p.s.key]
      const pts = []
      let bucket = -1
      for (let i = first; i < ts.length; i++) {
        const x = this.x(ts[i])
        const b = Math.floor(x / step)
        const v = vals[i] ?? 0
        if (b === bucket) pts[pts.length - 1][1] = Math.max(pts[pts.length - 1][1], v)
        else pts.push([x, v])
        bucket = b
      }
      if (!pts.length) {
        p.line.setAttribute('d', '')
        p.area.setAttribute('d', '')
        p.hotLine.setAttribute('d', '')
        p.tip.setAttribute('visibility', 'hidden')
        continue
      }
      const line = pts.map(([x, v], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${this.y(v, p.s.side).toFixed(1)}`).join('')
      const base = this.mirrored ? H / 2 : H - 1
      p.line.setAttribute('d', line)
      p.hotLine.setAttribute('d', line)
      p.area.setAttribute('d', `${line}L${pts.at(-1)[0].toFixed(1)} ${base}L${pts[0][0].toFixed(1)} ${base}Z`)
      const last = vals[ts.length - 1] ?? 0
      p.tip.setAttribute('visibility', 'visible')
      p.tip.setAttribute('cx', this.x(ts.at(-1)).toFixed(1))
      p.tip.setAttribute('cy', this.y(last, p.s.side).toFixed(1))
      p.tip.classList.toggle('hot', hot !== null && last >= hot)
    }

    const hotY = hot === null || hot >= this.top ? -1 : this.y(hot, 'up')
    this.clip.setAttribute('width', W)
    this.clip.setAttribute('height', Math.max(0, hotY))
    // Faint ink on a chart about this measure, red only once the line has crossed it;
    // on a small multiple it appears only when crossed. It starts after the scale label
    // and names itself at the right end, so it never reads as the top of the scale.
    const crossed = hot !== null && peak >= hot
    const showLimit = hotY > 0 && (this.big || crossed)
    this.limit.setAttribute('visibility', showLimit ? 'visible' : 'hidden')
    this.limit.classList.toggle('crossed', crossed)
    this.limitLabel.hidden = !showLimit
    this.limitLabel.classList.toggle('crossed', crossed)
    if (showLimit) {
      this.topLabel.textContent = this.tick(this.top)
      const y = Math.round(hotY) + 0.5
      this.limit.setAttribute('x1', this.topLabel.offsetLeft + this.topLabel.offsetWidth + 8)
      this.limit.setAttribute('x2', W)
      this.limit.setAttribute('y1', y)
      this.limit.setAttribute('y2', y)
      this.limitLabel.textContent = this.hotLabel ? this.hotLabel(hot) : this.tick(hot)
      this.limitLabel.style.top = `${Math.max(0, y + 3).toFixed(1)}px`
    }

    const lines = this.mirrored ? [3, H / 2, H - 3] : [3, H - 1]
    this.grid.replaceChildren(...lines.map((y) => svg('line', { x1: 0, x2: W, y1: Math.round(y) + 0.5, y2: Math.round(y) + 0.5 })))
    this.topLabel.textContent = this.tick(this.top)
    if (this.bottomLabel) this.bottomLabel.textContent = this.tick(this.top)
    if (this.ownsAxis) this.axis.update(d.now, W, ts[first])
    if (this.describe) this.plot.setAttribute('aria-label', this.describe(d, first))
    this.drawCursor()
  }

  drawValue(i = null) {
    const v = this.valueOf(i)
    if (typeof v === 'string') this.valueEl.textContent = v
    else this.valueEl.replaceChildren(...v)
  }

  drawCursor() {
    const d = this.data
    const t = this.cursor?.t ?? this.ownT ?? null
    if (!d || !this.w || t === null || !d.t.length) {
      this.curLine.setAttribute('visibility', 'hidden')
      this.curDots.replaceChildren()
      this.tips.removeAttribute('opacity')
      this.axis?.mark(null)
      this.el.classList.remove('reading')
      return this.drawValue(null)
    }
    const i = nearest(d.t, t)
    const x = this.x(d.t[i]).toFixed(1)
    this.curLine.setAttribute('x1', x)
    this.curLine.setAttribute('x2', x)
    this.curLine.setAttribute('visibility', 'visible')
    this.curDots.replaceChildren(...this.series.map((s) => svg('circle', { r: 3.5, cx: x, cy: this.y(d[s.key][i] ?? 0, s.side).toFixed(1) })))
    this.tips.setAttribute('opacity', '0.25')
    this.axis?.mark(d.t[i], Number(x), this.w)
    this.el.classList.add('reading')
    this.drawValue(i)
  }

  setT(t) {
    if (this.cursor) this.cursor.set(t)
    else {
      this.ownT = t
      this.drawCursor()
    }
  }

  // Mouse hover reads; a finger reads while it drags sideways (vertical drags scroll).
  bindPointer() {
    const at = (e) => {
      const d = this.data
      if (!d || !d.t.length) return null
      const r = this.plot.getBoundingClientRect()
      const t = d.now - (1 - (e.clientX - r.left) / r.width) * WINDOW
      if (t < d.t[0] - 4000) return null
      return d.t[nearest(d.t, t)]
    }
    this.plot.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' || this.plot.hasPointerCapture?.(e.pointerId)) this.setT(at(e))
    })
    this.plot.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return
      try {
        this.plot.setPointerCapture(e.pointerId)
      } catch { /* pointer already gone */ }
      this.setT(at(e))
    })
    const leave = () => this.setT(null)
    this.plot.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && leave())
    this.plot.addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && leave())
    this.plot.addEventListener('pointercancel', leave)
    this.plot.addEventListener('blur', leave)
    this.plot.addEventListener('keydown', (e) => {
      const d = this.data
      if (!d?.t.length) return
      const cur = this.cursor?.t ?? this.ownT ?? d.t.at(-1)
      const minute = 60_000
      const to = { ArrowLeft: cur - minute, ArrowRight: cur + minute, Home: d.t[0], End: d.t.at(-1) }[e.key]
      if (e.key === 'Escape') return leave()
      if (to === undefined) return
      e.preventDefault()
      this.setT(d.t[nearest(d.t, Math.min(d.t.at(-1), Math.max(d.t[0], to)))])
    })
  }

  // The same hour as a table, minute by minute: every value reachable without a pointer.
  tableTwin(label, { cols }) {
    this.tableCols = cols
    this.tbody = h('tbody')
    const det = h('details.tc-table', null,
      h('summary', null, 'Valori minuto per minuto'),
      h('div.tc-table-scroll', null, h('table', null,
        h('caption.sr', null, `${label}, ultima ora`),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Ora'), cols.map((c) => h('th', { scope: 'col' }, c.label)))),
        this.tbody)))
    det.addEventListener('toggle', () => {
      this.tableOpen = det.open
      if (det.open) this.fillTable()
    })
    return det
  }

  fillTable() {
    const d = this.data
    if (!d) return
    const minutes = new Map()
    for (let i = 0; i < d.t.length; i++) {
      if (d.t[i] < d.now - WINDOW) continue
      const m = Math.floor(d.t[i] / 60_000) * 60_000
      if (!minutes.has(m)) minutes.set(m, [])
      minutes.get(m).push(i)
    }
    const rows = [...minutes.entries()].reverse().map(([m, idx]) => h('tr', null, h('th', { scope: 'row' }, clock(m)),
      this.tableCols.map((c) => {
        const vals = idx.map((i) => d[c.key][i] ?? 0)
        const v = c.peak ? Math.max(...vals) : vals.reduce((a, b) => a + b, 0) / vals.length
        return h('td', null, c.fmt(v))
      })))
    this.tbody.replaceChildren(...rows)
  }

  destroy() {
    this.ro.disconnect()
    this.offCursor?.()
  }
}

// Quarter-hour marks under a chart (or under a stack of them), plus the time
// being read while a finger or the pointer is on the plot.
export class Axis {
  constructor() {
    this.el = h('div.tc-axis', { 'aria-hidden': 'true' })
    this.chip = h('span.tc-at')
    this.since = h('span.tc-since')
  }

  update(now, W, firstT) {
    this.now = now
    // After a restart the hour starts later: say from when, where the line begins.
    const gap = firstT !== undefined && firstT - (now - WINDOW) > 3 * 60_000
    const x0 = gap ? W * (1 - (now - firstT) / WINDOW) : 0
    const before = x0 > 120
    const [from, to] = !gap ? [0, 0] : before ? [x0 - 100, x0 + 4] : [x0 - 4, x0 + 100]
    this.since.textContent = gap ? `dati dalle ${clock(firstT)}` : ''
    this.since.style.left = gap ? `${(before ? x0 - 8 : x0 + 8).toFixed(1)}px` : ''
    this.since.style.transform = before ? 'translateX(-100%)' : ''
    const kids = []
    const q = 15 * 60_000
    for (let t = Math.ceil((now - WINDOW) / q) * q; t <= now; t += q) {
      const x = W * (1 - (now - t) / WINDOW)
      if (x < 15 || x > W - 15 || (x > from - 20 && x < to + 20)) continue
      kids.push(h('span.tc-tick', { style: `left:${x.toFixed(1)}px` }, clock(t)))
    }
    this.el.replaceChildren(...kids, this.since, this.chip)
  }

  mark(t, x, W) {
    this.el.classList.toggle('reading', t !== null)
    if (t === null) return
    this.chip.textContent = clockS(t)
    this.chip.style.left = `${Math.min(Math.max(x, 34), W - 34).toFixed(1)}px`
  }
}
