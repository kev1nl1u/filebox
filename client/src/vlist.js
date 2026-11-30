import { h, icon, marked } from './dom.js'
import { size, date, count, dirname, tildify } from './format.js'
import { kind, ICON } from './filetypes.js'
import { state } from './state.js'

// Fixed-height rows, only the visible window in the DOM: node_modules or
// /usr/lib stay smooth on a phone. Row height comes from the skin (--row-h).
export class VList {
  constructor(scroller, { render, onClick, onLong }) {
    this.scroller = scroller
    this.render = render
    this.items = []
    this.rows = new Map()
    this.inner = h('div.vlist', { role: 'presentation' })
    scroller.prepend(this.inner)
    this.measure()
    scroller.addEventListener('scroll', () => this.schedule(), { passive: true })
    this.ro = new ResizeObserver(() => this.schedule())
    this.ro.observe(scroller)
    this.bindPointer(onClick, onLong)
  }

  measure() {
    const v = parseFloat(getComputedStyle(this.scroller).getPropertyValue('--row-h'))
    this.rh = Number.isFinite(v) && v > 0 ? v : 64
  }

  setItems(items, { keepScroll = false } = {}) {
    this.items = items
    this.measure()
    this.inner.style.height = `${items.length * this.rh}px`
    for (const el of this.rows.values()) el.remove()
    this.rows.clear()
    if (!keepScroll) this.scroller.scrollTop = 0
    this.paint()
  }

  schedule() {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.paint()
    })
  }

  paint() {
    const top = this.scroller.scrollTop - this.inner.offsetTop
    const height = this.scroller.clientHeight
    const first = Math.max(0, Math.floor(top / this.rh) - 8)
    const last = Math.min(this.items.length, Math.ceil((top + height) / this.rh) + 8)
    for (const [i, el] of this.rows) {
      if (i < first || i >= last) {
        el.remove()
        this.rows.delete(i)
      }
    }
    for (let i = first; i < last; i++) {
      if (this.rows.has(i)) continue
      const el = this.render(this.items[i], i)
      el.style.transform = `translateY(${i * this.rh}px)`
      el.dataset.i = i
      el.setAttribute('aria-setsize', this.items.length)
      el.setAttribute('aria-posinset', i + 1)
      this.inner.append(el)
      this.rows.set(i, el)
    }
  }

  repaint() {
    for (const el of this.rows.values()) el.remove()
    this.rows.clear()
    this.paint()
  }

  scrollToIndex(i, center = false) {
    const y = i * this.rh + this.inner.offsetTop
    const s = this.scroller
    if (center) s.scrollTop = Math.max(0, y - s.clientHeight / 2 + this.rh / 2)
    else if (y < s.scrollTop) s.scrollTop = y
    else if (y + this.rh > s.scrollTop + s.clientHeight) s.scrollTop = y + this.rh - s.clientHeight
    this.paint()
  }

  // Tap opens, long press (or right click) opens the item's actions.
  bindPointer(onClick, onLong) {
    let lp = null
    const indexOf = (e) => {
      const row = e.target.closest?.('.row')
      return row && row.dataset.i !== undefined ? Number(row.dataset.i) : -1
    }
    this.scroller.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const i = indexOf(e)
      if (i < 0) return
      lp = { i, x: e.clientX, y: e.clientY, fired: false }
      lp.timer = setTimeout(() => {
        lp.fired = true
        navigator.vibrate?.(8)
        onLong?.(lp.i, e)
      }, 480)
    })
    const cancel = () => {
      if (lp) clearTimeout(lp.timer)
    }
    this.scroller.addEventListener('pointermove', (e) => {
      if (lp && !lp.fired && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) {
        clearTimeout(lp.timer)
        lp = null
      }
    })
    this.scroller.addEventListener('pointerup', cancel)
    this.scroller.addEventListener('pointercancel', () => {
      cancel()
      lp = null
    })
    this.scroller.addEventListener('click', (e) => {
      if (lp?.fired) {
        lp = null
        e.preventDefault()
        return
      }
      lp = null
      const i = indexOf(e)
      if (i >= 0) onClick?.(i, e)
    })
    this.scroller.addEventListener('contextmenu', (e) => {
      const i = indexOf(e)
      if (i < 0) return
      e.preventDefault()
      if (lp?.fired) return
      cancel()
      lp = null
      onLong?.(i, e)
    })
  }

  destroy() {
    this.ro.disconnect()
  }
}

// One row renderer for folders, search results and the trash.
export function renderRow(entry, { filter = '', maxSize = 0, showPath = false, meta } = {}) {
  const k = kind(entry)
  const dirty = state.drafts.has(entry.path)
  const selected = state.selecting && state.selected.has(entry.path)
  const readOnly = entry.type === 'file' && !entry.writable

  const metaEl = h('span.row-meta')
  if (meta) {
    metaEl.append(meta)
  } else {
    const parts = []
    if (dirty) parts.push(h('span.draft', null, 'bozza non salvata'))
    if (showPath) parts.push(tildify(dirname(entry.path), state.me?.home))
    if (entry.type === 'dir') {
      if (entry.count !== undefined) parts.push(count(entry.count))
      else if (!entry.enterable) parts.push(h('span.warn', null, 'non accessibile'))
    } else if (entry.type === 'file') {
      parts.push(h('span.m-size', null, size(entry.size)))
    }
    parts.push(date(entry.mtime))
    if (entry.link !== undefined) parts.push(`→ ${entry.link}`)
    if (entry.type === 'broken') parts.push(h('span.warn', null, 'collegamento interrotto'))
    if (readOnly || (entry.type === 'dir' && entry.enterable && !entry.writable)) {
      parts.push(entry.owner !== state.me?.user ? `sola lettura · ${entry.owner}` : 'sola lettura')
    }
    parts.forEach((p, i) => {
      if (i) metaEl.append(' · ')
      metaEl.append(p)
    })
  }

  return h('div.row', {
    role: 'option',
    id: `row-${encodeURIComponent(entry.path)}`,
    'aria-selected': state.selecting ? String(selected) : null,
    dataset: { type: entry.type, ...(entry.link !== undefined ? { link: '1' } : {}) },
  },
  h('span.row-m', null,
    icon(ICON[k] || 'file', 'ic'),
    h('span.dot'),
    h('span.check', null, icon('check')),
    dirty ? h('span.pen', { title: 'Bozza non salvata' }) : null,
    readOnly ? icon('lock', 'badge') : entry.link !== undefined ? icon('link', 'badge') : null),
  h('span.row-c', null,
    h('span.row-n', null, marked(entry.name, filter)),
    metaEl),
  h('span.row-x', null,
    entry.type === 'file' ? h('span.row-size', null, size(entry.size)) : null,
    entry.type === 'file' && maxSize > 0
      ? h('span.w', { title: size(entry.size) }, h('i', { style: `width:${Math.max(2, (entry.size / maxSize) * 100).toFixed(1)}%` }))
      : null,
    icon('chev', 'chev')))
}

export function skeletonRows(n = 8) {
  return Array.from({ length: n }, (_, i) =>
    h('div.row.skel', { style: `transform:translateY(calc(${i} * var(--row-h)))`, 'aria-hidden': 'true' },
      h('span.row-m'), h('span.row-c', null, h('span.row-n', null, '·'), h('span.row-meta', null, '·'))))
}
