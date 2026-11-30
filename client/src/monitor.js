import { h, icon } from './dom.js'
import { api } from './api.js'
import { state } from './state.js'
import { header, iconButton } from './header.js'
import { go, SERVER_TABS } from './router.js'
import { size, rate, pct, sizeShort, duration, number, clock, date, basename, dirname, tildify } from './format.js'
import { openSheet, confirm, menu } from './sheets.js'
import { toast, toastError } from './toast.js'
import { TimeChart, Cursor, Axis, ceilBytes } from './chart.js'
import { copyPath } from './actions.js'

// The Server page: the machine's vital signs, its services and containers, its
// processes. Numbers come every two seconds while the page is visible.
const POLL_MS = 2000
const TAB_LABEL = { panoramica: 'Panoramica', cpu: 'CPU', ram: 'RAM', disco: 'Disco', rete: 'Rete', processi: 'Processi' }
const KIND_ICON = { container: 'box', service: 'cog', user: 'cog', init: 'cog', session: 'term', scope: 'term' }
const KIND_LABEL = { container: 'container', service: 'servizio', user: 'servizio utente', init: 'avvio del sistema' }
const PROC_STATE = { R: 'in esecuzione', S: 'in attesa', D: 'in attesa del disco', Z: 'zombie', T: 'sospeso', t: 'sospeso dal debugger', I: 'inattivo', X: 'terminato' }
const GROUP_SORT = { mem: 'RAM', cpu: 'CPU', io: 'Disco', pids: 'Processi', name: 'Nome' }
const PROC_SORT = { mem: 'RAM', cpu: 'CPU', start: 'Più recenti', pid: 'PID', name: 'Nome' }
const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' })
const WINDOW = 60 * 60 * 1000
const HKEYS = ['t', 'cpu', 'mem', 'rx', 'tx', 'rd', 'wr', 'temp']
const deg = (c) => (c === null || c === undefined ? '' : `${c.toLocaleString('it-IT', { maximumFractionDigits: 0 })} °C`)
const mhz = (m) => (m >= 1000 ? `${(m / 1000).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} GHz` : `${m} MHz`)
const SENSOR_CHIP = { coretemp: 'CPU', k10temp: 'CPU', zenpower: 'CPU', acpitz: 'Scheda madre (ACPI)', nvme: 'SSD NVMe', drivetemp: 'Disco',
  radeon: 'Scheda video', amdgpu: 'Scheda video', nouveau: 'Scheda video', pch_skylake: 'Chipset', iwlwifi_1: 'Wi‑Fi' }
function sensorName(t) {
  const chip = SENSOR_CHIP[t.chip] || t.chip
  const label = t.label.replace(/^Package id \d+$/, 'pacchetto').replace(/^Core (\d+)$/, (_, n) => `core ${Number(n) + 1}`)
  return /^(temp|fan)\d+$/.test(t.label) ? `${chip} ${t.label.replace(/\D+/, '#')}` : `${chip}, ${label}`
}

const sick = (g) => g.failed || g.container?.health === 'unhealthy' || ['restarting', 'dead'].includes(g.container?.state)
const stopped = (g) => g.kind === 'container' && g.container?.state && g.container.state !== 'running'
const io = (g) => (g.rd || 0) + (g.wr || 0)
const setText = (el, text) => {
  if (el.textContent !== text) el.textContent = text
}

export function mountServer(pane, route) {
  const v = {
    loaded: false, error: null, host: null, now: null, boot: 0, fs: [], net: null, alerts: [],
    hist: { t: [], cpu: [], mem: [], rx: [], tx: [], rd: [], wr: [], temp: [], now: 0 },
    groups: null, dockerNote: null, names: new Map(), procs: null, kernel: 0, self: 0,
  }
  const ui = { tab: null, mode: 'groups', sort: { groups: 'mem', procs: 'mem' }, filter: '', only: null, paused: false, holdUntil: 0, sheet: 0 }
  // Processes asked to close: struck through until they are gone.
  const ending = new Map()

  // ---------- shell: header with tabs, status line, panel ----------
  const pauseBtn = iconButton('pause', 'Metti in pausa', () => setPaused(!ui.paused), { 'aria-pressed': 'false' })
  const last = state.settings.lastPath || state.me.home
  const hdr = header({
    kind: 'page', title: 'Server', actions: [pauseBtn],
    back: { label: basename(last) || '/', aria: `Torna a ${last}`, onClick: () => (history.length > 1 ? history.back() : go({ page: 'folder', path: last, file: null })) },
  })
  const tabs = h('nav.tabs', { role: 'tablist', 'aria-label': 'Sezioni del server' }, SERVER_TABS.map((t) => h('button.tab', {
    type: 'button', role: 'tab', id: `srv-tab-${t}`, 'aria-controls': 'srv-panel', dataset: { tab: t },
    on: { click: () => pick(t) },
  }, h('span', null, TAB_LABEL[t]))))
  tabs.addEventListener('keydown', (e) => {
    const i = SERVER_TABS.indexOf(ui.tab)
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: SERVER_TABS.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const t = SERVER_TABS[(to + SERVER_TABS.length) % SERVER_TABS.length]
    pick(t)
    requestAnimationFrame(() => tabs.querySelector(`[data-tab="${t}"]`)?.focus())
  })
  hdr.dataset.crumbs = 'tabs'
  hdr.append(tabs)
  // On a narrow phone the strip scrolls: fade the edge that has more tabs behind it.
  const edges = () => {
    tabs.classList.toggle('more-left', tabs.scrollLeft > 2)
    tabs.classList.toggle('more-right', tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 2)
  }
  tabs.addEventListener('scroll', edges, { passive: true })
  const tabsRo = new ResizeObserver(edges)
  tabsRo.observe(tabs)

  const dot = h('span.srv-dot', { 'aria-hidden': 'true' })
  const upEl = h('span.srv-up')
  const liveEl = h('span.srv-live')
  const status = h('div.fv-status.srv-status', null, dot, upEl, liveEl)
  const panel = h('div.page-scroll.srv', { id: 'srv-panel', role: 'tabpanel', tabIndex: -1 })
  pane.replaceChildren(hdr, status, panel)
  const hold = (ms) => {
    ui.holdUntil = Math.max(ui.holdUntil, Date.now() + ms)
  }
  panel.addEventListener('scroll', () => hold(1200), { passive: true })
  panel.addEventListener('pointerdown', () => hold(4000))
  panel.addEventListener('pointerup', () => hold(1500))

  function pick(t) {
    if (t !== ui.tab) go({ page: 'server', tab: t }, { replace: true })
  }

  let view = null
  function showTab(t) {
    ui.tab = t
    for (const b of tabs.children) {
      const on = b.dataset.tab === t
      b.setAttribute('aria-selected', String(on))
      b.tabIndex = on ? 0 : -1
      if (on) tabs.scrollLeft = Math.max(0, b.offsetLeft - (tabs.clientWidth - b.offsetWidth) / 2)
    }
    edges()
    panel.setAttribute('aria-labelledby', `srv-tab-${t}`)
    view?.destroy?.()
    view = BUILD[t]()
    panel.replaceChildren(view.el)
    panel.scrollTop = 0
    if (v.loaded) view.update()
    else if (v.error) showError()
    if (v.loaded && ((needGroups() && !v.groups) || (needProcs() && !v.procs))) poll()
  }

  // ---------- data ----------
  const needGroups = () => ['panoramica', 'disco'].includes(ui.tab) || (ui.mode === 'groups' && ['cpu', 'ram', 'processi'].includes(ui.tab))
  const needProcs = () => ui.mode === 'procs' && ['cpu', 'ram', 'processi'].includes(ui.tab)
  let timer = 0
  let abort = null
  let failures = 0
  let lastT = 0

  async function poll() {
    clearTimeout(timer)
    abort?.abort()
    if (ui.paused || document.hidden) return
    const ctl = new AbortController()
    abort = ctl
    const params = lastT ? { since: String(lastT) } : { history: '1' }
    if (needGroups() || (needProcs() && !v.names.size)) params.groups = '1'
    if (needProcs()) params.procs = '1'
    try {
      merge(await api.sys(params, ctl.signal))
      failures = 0
      v.error = null
    } catch (err) {
      if (err.name === 'AbortError') return
      v.error = err
      failures++
    }
    if (ctl.signal.aborted) return
    render()
    timer = setTimeout(poll, failures ? Math.min(30_000, POLL_MS * 2 ** failures) : POLL_MS)
  }

  function merge(d) {
    Object.assign(v, { host: d.host, boot: d.boot, fs: d.fs, net: d.net, alerts: d.alerts })
    if (d.now) v.now = d.now
    const H = v.hist
    if (d.history) {
      for (const k of HKEYS) {
        const src = d.history[k] || d.history.t.map(() => null)
        if (!lastT) H[k] = src.slice()
        else H[k].push(...src)
      }
    }
    H.now = v.now?.t || Date.now()
    let cut = 0
    while (cut < H.t.length && H.t[cut] < H.now - WINDOW - 60_000) cut++
    if (cut) for (const k of HKEYS) H[k].splice(0, cut)
    lastT = H.t.at(-1) || lastT
    if (d.groups) {
      v.groups = d.groups.list
      v.dockerNote = d.groups.docker
      v.names = new Map(v.groups.map((g) => [g.id, g.name]))
    }
    if (d.procs) {
      v.procs = d.procs.list
      v.kernel = d.procs.kernel
      v.self = d.procs.self
      const alive = new Map(v.procs.map((p) => [p.pid, p]))
      for (const [pid, e] of ending) {
        const p = alive.get(pid)
        if (!p || p.start !== e.start) {
          // Gone: the struck-through row stays a moment so the closing is seen.
          e.goneAt ??= Date.now()
          if (Date.now() - e.goneAt > 1800) ending.delete(pid)
        } else if (!e.warned && Date.now() - e.at > 6000) {
          e.warned = true
          toast(`${e.name} è ancora aperto.`, { timeout: 8000, action: { label: 'Forza', onClick: () => terminate(p, 'KILL') } })
        }
      }
    }
    v.loaded = true
  }

  let lastBeat = 0
  function renderStatus() {
    setText(upEl, v.now ? `Acceso da ${duration(v.now.uptime)}` : '')
    setText(liveEl, ui.paused ? `In pausa${v.now ? ` dalle ${clock(v.now.t)}` : ''}`
      : v.error ? 'Non risponde, riprovo' : v.loaded ? 'In diretta' : 'Collego…')
    status.dataset.state = ui.paused ? 'paused' : v.error ? 'error' : 'live'
    if (!ui.paused && !v.error && v.now && v.now.t !== lastBeat) {
      lastBeat = v.now.t
      dot.classList.remove('beat')
      void dot.offsetWidth
      dot.classList.add('beat')
    }
  }

  function render() {
    renderStatus()
    if (v.loaded && view) {
      if (view.el.parentNode !== panel) panel.replaceChildren(view.el)
      view.update()
    } else if (v.error) {
      showError()
    }
  }

  function showError() {
    panel.replaceChildren(h('div.empty', null, icon('alert'), h('h2', null, 'Non riesco a leggere lo stato del server'),
      h('p', null, v.error.message), h('div.acts', null, h('button.btn.primary', { type: 'button', on: { click: () => poll() } }, 'Riprova'))))
  }

  function setPaused(p) {
    ui.paused = p
    pauseBtn.setAttribute('aria-pressed', String(p))
    pauseBtn.setAttribute('aria-label', p ? 'Riprendi' : 'Metti in pausa')
    pauseBtn.title = p ? 'Riprendi' : 'Metti in pausa'
    pauseBtn.replaceChildren(icon(p ? 'play' : 'pause'))
    if (p) {
      clearTimeout(timer)
      abort?.abort()
    } else {
      poll()
    }
    renderStatus()
  }

  const onVisible = () => (document.hidden ? (clearTimeout(timer), abort?.abort()) : poll())
  document.addEventListener('visibilitychange', onVisible)

  // ---------- formatting helpers ----------
  const totalMem = () => v.now?.mem.total || 1
  const pair = (a, av, b, bv) => [h('span.k', null, a), ` ${av}`, h('span.k', null, ' · '), h('span.k', null, b), ` ${bv}`]
  const groupName = (id) => v.names.get(id) || basename(id).replace(/\.(service|scope)$/, '').replace(/^docker-(\w{12}).*/, '$1') || 'kernel'
  const at = (key, i) => (i === null ? null : v.hist[key][i])
  const procList = () => v.procs && [...v.procs, ...[...ending.values()].filter((e) => e.goneAt).map((e) => e.proc)]

  function cpuText(hst) {
    const tpc = hst.threadsPerCore || 1
    const phys = Math.round(hst.cores / tpc)
    return `${hst.cpu || 'CPU'}, ${tpc > 1 ? `${phys} core, ${hst.cores} thread` : `${hst.cores} core`}`
  }
  function diskText(x) {
    return [x.model || x.name, size(x.size), x.ssd ? 'SSD' : 'disco rotante', x.bus].filter(Boolean).join(', ')
  }

  function kindLabel(g) {
    if (g.kind === 'session' || g.kind === 'scope') return g.where
    return KIND_LABEL[g.kind] || g.kind
  }


  // ---------- charts ----------
  const describeLine = (key, fmt, label) => (d, first) => {
    const vals = d[key].slice(first)
    if (!vals.length) return `${label}: nessun dato ancora.`
    const max = Math.max(...vals)
    return `${label} nell'ultima ora: ora ${fmt(vals.at(-1))}, massimo ${fmt(max)} alle ${clock(d.t[first + vals.indexOf(max)])}.`
  }

  const cpuChart = (o = {}) => new TimeChart({
    label: 'CPU', ic: 'cpu', series: [{ key: 'cpu', side: 'up' }],
    scale: () => 100, tick: () => '100%', hot: 90, hotLabel: () => 'limite 90%',
    value: (i) => (v.now ? pct(i === null ? v.now.cpu.busy : at('cpu', i)) : ''),
    describe: describeLine('cpu', pct, 'CPU'), ...o,
  })
  const ramChart = (o = {}) => new TimeChart({
    label: 'RAM', ic: 'ram', series: [{ key: 'mem', side: 'up' }],
    scale: () => totalMem(), tick: (top) => sizeShort(top), hot: () => (v.now ? totalMem() * 0.9 : null),
    hotLabel: (x) => `limite ${size(x)}`,
    value: (i) => (v.now ? `${size(i === null ? v.now.mem.used : at('mem', i))} su ${size(totalMem())}` : ''),
    describe: describeLine('mem', size, 'RAM in uso'), ...o,
  })
  const netChart = (o = {}) => new TimeChart({
    label: 'Rete', ic: 'net', series: [{ key: 'tx', side: 'up', name: 'su' }, { key: 'rx', side: 'down', name: 'giù' }],
    scale: (peak) => ceilBytes(peak, 64 * 1024), tick: (top) => `${sizeShort(top)}/s`,
    value: (i) => (v.now ? pair('su', rate(i === null ? v.now.net.tx : at('tx', i)), 'giù', rate(i === null ? v.now.net.rx : at('rx', i))) : ''),
    describe: describeLine('rx', rate, 'Rete, dati ricevuti'), ...o,
  })
  const diskChart = (o = {}) => new TimeChart({
    label: 'Disco', ic: 'disk', series: [{ key: 'wr', side: 'up', name: 'scritti' }, { key: 'rd', side: 'down', name: 'letti' }],
    scale: (peak) => ceilBytes(peak, 1024 * 1024), tick: (top) => `${sizeShort(top)}/s`,
    value: (i) => (v.now ? pair('scritti', rate(i === null ? v.now.disk.wr : at('wr', i)), 'letti', rate(i === null ? v.now.disk.rd : at('rd', i))) : ''),
    describe: describeLine('wr', rate, 'Disco, dati scritti'), ...o,
  })

  const cpuHot = () => v.now?.sensors?.temps.find((t) => ['coretemp', 'k10temp', 'zenpower'].includes(t.chip) && t.high)?.high ?? 85
  const hasTemp = () => v.now?.sensors?.cpu !== null && v.now?.sensors?.cpu !== undefined
  const tempChart = (o = {}) => new TimeChart({
    label: 'Temperatura CPU', ic: 'pulse', series: [{ key: 'temp', side: 'up' }],
    scale: (peak) => Math.max(100, Math.ceil(peak / 10) * 10), tick: (top) => `${top} °C`,
    hot: cpuHot, hotLabel: (x) => `alta ${deg(x)}`,
    value: (i) => (hasTemp() ? deg(i === null ? v.now.sensors.cpu : at('temp', i)) : 'non disponibile'),
    describe: describeLine('temp', deg, 'Temperatura CPU'), ...o,
  })

  // ---------- shared pieces ----------
  const section = (title, kids, extra = null, cls = '') => h(`section.srv-sec${cls}`, null,
    h('div.srv-sec-hd', null, h('h2', null, title), extra), ...kids)
  const moreBtn = (label, onClick) => h('button.btn.ghost.srv-more', { type: 'button', on: { click: onClick } }, label)
  const facts = (rows) => rows.filter(Boolean).flatMap(([k, val, cls]) => [h('dt', null, k), h(`dd${cls ? '.' + cls : ''}`, null, val)])
  const linkBtn = (text, onClick) => h('button.srv-link', { type: 'button', on: { click: onClick } }, text)

  function seg(onChange) {
    const el = h('div.seg.srv-seg', { role: 'group', 'aria-label': 'Cosa elencare' })
    const draw = () => {
      const n = (list) => (list ? ` ${number(list.length)}` : '')
      el.replaceChildren(
        h('button', { type: 'button', 'aria-pressed': String(ui.mode === 'groups'), on: { click: () => set('groups') } }, 'Servizi', h('span.n', null, n(v.groups))),
        h('button', { type: 'button', 'aria-pressed': String(ui.mode === 'procs'), on: { click: () => set('procs') } }, 'Processi', h('span.n', null, n(v.procs))))
    }
    const set = (mode) => {
      if (mode === ui.mode) return
      ui.mode = mode
      draw()
      onChange()
      poll()
    }
    draw()
    return { el, draw }
  }

  // ---------- live lists ----------
  // Rows keep their place while a finger is on the page, a sheet is open or a
  // row has focus; otherwise they re-sort with every sample.
  function liveList({ limit = Infinity, kind, sortKey, metric, empty }) {
    const el = h('div.srv-list')
    const rows = new Map()
    let order = []
    const frozen = () => Date.now() < ui.holdUntil || ui.sheet > 0 || el.contains(document.activeElement)

    function sorted(items) {
      const key = sortKey()
      const by = {
        mem: (a, b) => (b.mem ?? -1) - (a.mem ?? -1),
        cpu: (a, b) => (b.cpu ?? -1) - (a.cpu ?? -1) || (b.mem ?? -1) - (a.mem ?? -1),
        io: (a, b) => io(b) - io(a) || (b.mem ?? -1) - (a.mem ?? -1),
        pids: (a, b) => (b.pids ?? 0) - (a.pids ?? 0),
        start: (a, b) => b.start - a.start,
        pid: (a, b) => a.pid - b.pid,
        name: (a, b) => collator.compare(a.name, b.name),
      }[key]
      // Problems first, stopped containers last: the order of attention.
      const rank = (x) => (kind === 'groups' ? (sick(x) ? 0 : stopped(x) ? 2 : 1) : 1)
      return items.slice().sort((a, b) => rank(a) - rank(b) || by(a, b) || collator.compare(a.name, b.name))
    }

    function update(items) {
      if (!items) {
        el.replaceChildren(...Array.from({ length: Math.min(limit, 5) }, () => h('div.row.skel', { 'aria-hidden': 'true' },
          h('span.row-m'), h('span.row-c', null, h('span.row-n', null, '·'), h('span.row-meta', null, '·')))))
        rows.clear()
        order = []
        return
      }
      const list = sorted(items).slice(0, limit)
      const key = metric()
      const max = list.reduce((m, x) => Math.max(m, valueOf(x, key) || 0), 0)
      const ids = list.map((x) => idOf(x))
      const next = frozen() ? [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))] : ids
      const byId = new Map(list.map((x) => [idOf(x), x]))
      for (const id of [...rows.keys()]) {
        if (!byId.has(id)) {
          rows.get(id).el.remove()
          rows.delete(id)
        }
      }
      for (const id of next) {
        const x = byId.get(id)
        let r = rows.get(id)
        if (!r) {
          r = makeRow(x)
          rows.set(id, r)
        }
        fill(r, x, key, max)
      }
      if (next.join('\n') !== order.join('\n') || el.children.length !== next.length || el.querySelector('.skel')) {
        el.replaceChildren(...next.map((id) => rows.get(id).el))
      }
      order = next
      if (!list.length) el.replaceChildren(empty())
    }

    const idOf = (x) => (kind === 'groups' ? x.id : `${x.pid}:${x.start}`)
    const valueOf = (x, key) => (key === 'io' ? io(x) : key === 'cpu' ? x.cpu : x.mem)

    function makeRow(x) {
      const r = {
        ic: h('span.ic-host'), name: h('span.row-n'), meta: h('span.row-meta'), num: h('span.row-size'), bar: h('i'), pen: h('span.pen'),
      }
      r.el = h('button.row.srv-row', { type: 'button', on: { click: () => (kind === 'groups' ? openGroup(r.x) : openProc(r.x)) } },
        h('span.row-m', null, r.ic, h('span.dot'), r.pen),
        h('span.row-c', null, r.name, r.meta),
        h('span.row-x', null, r.num, h('span.w', null, r.bar)))
      r.el.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        r.el.click()
      })
      return r
    }

    function fill(r, x, key, max) {
      r.x = x
      const val = valueOf(x, key)
      if (kind === 'groups') {
        const ic = KIND_ICON[x.kind] || 'cog'
        if (r.icName !== ic) {
          r.ic.replaceChildren(icon(ic, 'ic'))
          r.icName = ic
        }
        r.el.dataset.kind = x.kind
        r.el.dataset.state = x.failed ? 'failed' : x.container?.health === 'unhealthy' ? 'sick' : stopped(x) ? 'stopped' : 'up'
        // Five "claude" windows differ by where they work: the folder rides beside the name.
        const dir = x.dir ? tildify(x.dir, state.me.home) : ''
        if (r.nameSig !== `${x.name}\n${dir}`) {
          r.nameSig = `${x.name}\n${dir}`
          r.name.replaceChildren(x.name, dir ? h('span.row-dir', null, dir) : '')
        }
        const parts = []
        if (x.failed) parts.push(h('span.bad', null, 'in errore'))
        else if (stopped(x)) parts.push(x.container.state === 'restarting' ? h('span.bad', null, 'si riavvia di continuo')
          : x.container.exitCode ? h('span.bad', null, `fermo, uscito con codice ${x.container.exitCode}`) : 'fermo')
        else if (key === 'io') parts.push(`scritti ${rate(x.wr)}`, `letti ${rate(x.rd)}`)
        else if (key === 'cpu') parts.push(`${pct(x.cpu)} CPU`, size(x.mem))
        else parts.push(size(x.mem), `${pct(x.cpu)} CPU`)
        if (x.container?.health === 'unhealthy') parts.push(h('span.bad', null, 'non in salute'))
        parts.push(kindLabel(x))
        meta(r, parts)
        setText(r.num, x.mem === null ? '' : key === 'io' ? rate(io(x)) : key === 'cpu' ? pct(x.cpu) : size(x.mem))
        r.pen.hidden = !sick(x)
      } else {
        if (!r.icName) {
          r.ic.replaceChildren(icon(KIND_ICON[groupKind(x.g)] || 'term', 'ic'))
          r.icName = true
        }
        const end = ending.get(x.pid)
        r.el.classList.toggle('ending', Boolean(end))
        r.el.dataset.state = x.state === 'Z' ? 'sick' : 'up'
        setText(r.name, x.name)
        const parts = end ? [h('span.bad', null, end.goneAt ? `chiuso alle ${clock(end.goneAt)}` : `chiusura chiesta alle ${clock(end.at)}`)]
          : key === 'cpu' ? [`${pct(x.cpu)} CPU`, size(x.mem)] : [size(x.mem), `${pct(x.cpu)} CPU`]
        if (x.state === 'Z') parts.push(h('span.bad', null, 'zombie'))
        const gn = groupName(x.g)
        parts.push(x.user)
        if (gn !== x.name && gn !== x.user) parts.push(gn)
        meta(r, parts)
        setText(r.num, key === 'cpu' ? pct(x.cpu) : size(x.mem))
        r.pen.hidden = true
      }
      r.el.setAttribute('aria-label', `${x.name}, ${r.meta.textContent}${kind === 'procs' ? `, PID ${x.pid}` : ''}`)
      const raw = key === 'cpu' ? Math.min(100, val || 0) : max > 0 && val ? (val / max) * 100 : 0
      const share = val ? Math.max(2, raw) : 0
      r.bar.style.width = `${share.toFixed(1)}%`
      r.bar.parentNode.hidden = !share
    }

    function meta(r, parts) {
      const sig = parts.map((p) => (typeof p === 'string' ? p : `<${p.textContent}>`)).join(' · ')
      if (r.sig === sig) return
      r.sig = sig
      r.meta.replaceChildren(...parts.flatMap((p, i) => (i ? [' · ', p] : [p])))
    }

    return { el, update }
  }

  function groupKind(g) {
    if (!g) return 'service'
    if (/docker-\w+\.scope$/.test(g)) return 'container'
    if (/(session-\w+|tmux-spawn-[\w-]+)\.scope$/.test(g)) return 'session'
    return 'service'
  }

  // ---------- consumers block (CPU, RAM, Disco) ----------
  function consumers({ title, key, limit = 8, groupsOnly = false }) {
    const box = h('div')
    const segCtl = groupsOnly ? null : seg(() => rebuild())
    const note = h('p.srv-note')
    let list = null
    const rebuild = () => {
      const mode = groupsOnly ? 'groups' : ui.mode
      list = liveList({
        limit, kind: mode, sortKey: () => key, metric: () => key,
        empty: () => h('p.srv-note', null, key !== 'io' ? 'Niente da mostrare.'
          : (v.now?.disk.rd || 0) + (v.now?.disk.wr || 0) > 0
            ? 'Il disco lavora, ma per nessun servizio in particolare: di solito è il kernel che svuota la cache o scrive il journal.'
            : 'In questo momento nessuno legge o scrive sul disco.'),
      })
      box.replaceChildren(list.el)
      update()
    }
    const update = () => {
      const mode = groupsOnly ? 'groups' : ui.mode
      segCtl?.draw()
      let items = mode === 'groups' ? v.groups : procList()
      if (items && mode === 'groups') items = items.filter((g) => g.mem !== null && (key !== 'io' || io(g) > 0))
      list.update(items)
      setText(note, mode === 'groups' && v.dockerNote ? v.dockerNote : '')
    }
    const all = moreBtn('Tutti', () => {
      ui.sort[groupsOnly ? 'groups' : ui.mode] = key
      if (groupsOnly) ui.mode = 'groups'
      pick('processi')
    })
    const el = section(title, [segCtl?.el, box, note], all, '.srv-consumers')
    rebuild()
    return { el, update }
  }

  // ---------- alerts ----------
  function alertsBox() {
    const el = h('div.srv-alerts')
    let sig = ''
    const update = () => {
      const s = JSON.stringify(v.alerts)
      if (s === sig) return
      sig = s
      el.replaceChildren(...(v.alerts || []).map((a) => {
        let title
        let text
        let act
        if (a.id === 'cpu') {
          title = `CPU al ${pct(a.pct)} nell'ultimo minuto`
          text = 'Qualcosa la sta occupando quasi tutta.'
          act = ['Chi la usa', () => pick('cpu')]
        } else if (a.id === 'mem') {
          title = `RAM quasi finita: ${size(a.available)} disponibili su ${size(a.total)}`
          text = 'Non c\'è swap: quando finisce, il kernel chiude il processo più pesante.'
          act = ['Chi la usa', () => pick('ram')]
        } else if (a.id === 'disk') {
          title = `Disco ${a.mount} pieno al ${pct((a.used / a.size) * 100)}`
          text = `Restano ${size(a.avail)} liberi.`
          act = ['Apri la cartella', () => go({ page: 'folder', path: a.mount, file: null })]
        } else if (a.id === 'failed') {
          title = a.units.length === 1 ? `Servizio in errore: ${a.units[0].replace(/\.service$/, '')}` : `${a.units.length} servizi in errore`
          text = a.units.length === 1 ? 'Systemd lo segna come fallito: non è in esecuzione.' : a.units.map((u) => u.replace(/\.service$/, '')).join(', ')
          act = ['Vedi', () => showProblems()]
        } else {
          title = a.list.length === 1 ? `${a.list[0].name} ${a.list[0].health === 'unhealthy' ? 'non è in salute' : 'si riavvia di continuo'}` : `${a.list.length} container in difficoltà`
          text = a.list.length === 1 ? 'Il suo controllo di salute non passa.' : a.list.map((c) => c.name).join(', ')
          act = ['Vedi', () => showProblems()]
        }
        return h('div.banner.srv-alert', { role: 'alert' }, icon('alert'),
          h('div.txt', null, h('b', null, title), h('span', null, text)),
          h('div.acts', null, h('button.btn', { type: 'button', on: { click: act[1] } }, act[0])))
      }))
    }
    return { el, update }
  }

  function showProblems() {
    ui.mode = 'groups'
    ui.only = 'problems'
    ui.filter = ''
    if (ui.tab === 'processi') showTab('processi')
    else pick('processi')
  }

  // ---------- tabs ----------
  const BUILD = {
    panoramica() {
      const cursor = new Cursor()
      const axis = new Axis()
      const charts = [
        cpuChart({ cursor, axis, axisOwner: true }), tempChart({ cursor, axis }), ramChart({ cursor, axis }), netChart({ cursor, axis }), diskChart({ cursor, axis }),
      ]
      const alerts = alertsBox()
      const heavy = liveList({ limit: 5, kind: 'groups', sortKey: () => 'mem', metric: () => 'mem', empty: () => h('p.srv-note', null, 'Niente in esecuzione.') })
      const machine = h('dl.facts.srv-facts')
      const el = h('div.srv-page.srv-pano', null,
        alerts.el,
        h('div.srv-cols', null,
          section('Ultima ora', [...charts.map((c) => c.el), axis.el], null, '.srv-multi'),
          h('div.srv-side', null,
            section('Più pesanti', [heavy.el], moreBtn('Tutti', () => {
              ui.mode = 'groups'
              ui.sort.groups = 'mem'
              pick('processi')
            })),
            section('Macchina', [machine]))))
      return {
        el,
        update() {
          alerts.update()
          for (const c of charts) c.update(v.hist)
          heavy.update(v.groups && v.groups.filter((g) => g.mem !== null))
          const n = v.now
          const hst = v.host
          machine.replaceChildren(...facts([
            (hst.vendor || hst.product) && ['Computer', [hst.vendor, hst.product].filter(Boolean).join(' ')],
            ['Sistema', `${hst.os} (${hst.arch})`],
            ['Kernel', hst.kernel, 'mono'],
            ['Processore', cpuText(hst)],
            n && hasTemp() && ['Temperatura CPU', deg(n.sensors.cpu)],
            hst.disks?.length && ['Dischi', hst.disks.map(diskText).join(' · ')],
            n && ['Memoria', `${size(n.mem.total)}, ${n.mem.swapTotal ? `swap ${size(n.mem.swapTotal)}` : 'nessuno swap'}`],
            n && ['Acceso', `dal ${date(v.boot)}, da ${duration(n.uptime)}`],
            n && ['Carico medio', `${n.load.map((x) => x.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })).join(' · ')} (1, 5, 15 minuti)`],
          ]))
        },
        destroy() {
          charts.forEach((c) => c.destroy())
        },
      }
    },

    cpu() {
      const chart = cpuChart({ height: 132, table: { cols: [{ key: 'cpu', label: 'Media', fmt: pct }, { key: 'cpu', label: 'Massimo', fmt: pct, peak: true }] } })
      const temp = tempChart({ height: 100, table: { cols: [{ key: 'temp', label: 'Temperatura', fmt: deg }, { key: 'temp', label: 'Massimo', fmt: deg, peak: true }] } })
      const cores = h('div.srv-meters')
      const breakdown = h('dl.facts.srv-facts')
      const sensors = h('dl.facts.srv-facts')
      const sensorsSec = section('Sensori', [sensors])
      const who = consumers({ title: 'Chi usa la CPU', key: 'cpu' })
      const el = h('div.srv-page', null, section('Ultima ora', [chart.el, temp.el]),
        h('div.srv-cols', null,
          h('div', null, section('Core', [cores]), section('Dettaglio', [breakdown]), sensorsSec),
          who.el))
      return {
        el,
        update() {
          const n = v.now
          if (!n) return
          chart.update(v.hist)
          temp.update(v.hist)
          meters(cores, n.cpu.cores.map((c, i) => [String(i + 1), c]))
          const fq = n.freq || []
          const fAvg = fq.length ? Math.round(fq.reduce((a, b) => a + b, 0) / fq.length) : null
          breakdown.replaceChildren(...facts([
            ['Processore', cpuText(v.host)],
            hasTemp() && ['Temperatura', deg(n.sensors.cpu)],
            fAvg && ['Frequenza', `${mhz(fAvg)} in media${fq.length > 1 ? ` (${fq.map(mhz).join(' · ')})` : ''}`],
            v.host.freqMax && ['Frequenza possibile', `da ${mhz(v.host.freqMin || 0)} a ${mhz(v.host.freqMax)}${v.host.governor ? `, profilo ${v.host.governor}` : ''}`],
            ['Programmi', pct(n.cpu.user)],
            ['Sistema', pct(n.cpu.system)],
            ['Attesa del disco', pct(n.cpu.iowait)],
            ['Rubata dall\'hypervisor', pct(n.cpu.steal)],
            ['Carico medio', `${n.load.map((x) => x.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })).join(' · ')} (1, 5, 15 minuti)`],
            n.psi.cpu !== null && ['In coda per la CPU', `${pct(n.psi.cpu)} del tempo, ultimi 10 secondi`],
          ]))
          const sn = n.sensors || { temps: [], fans: [] }
          const hw = v.host
          sensorsSec.hidden = !sn.temps.length && !sn.fans.length && !n.power?.length && !hw.vendor
          sensors.replaceChildren(...facts([
            ...sn.temps.map((t) => [sensorName(t), `${deg(t.c)}${t.high ? `, alta ${deg(t.high)}` : ''}${t.crit ? `, critica ${deg(t.crit)}` : ''}`,
              (t.crit && t.c >= t.crit - 5) || (t.high && t.c >= t.high) ? 'bad' : '']),
            ...sn.fans.map((f) => [sensorName(f), `${number(f.rpm)} giri/min`]),
            ...(n.power || []).map((p) => (p.type === 'Battery'
              ? [`Batteria ${p.name}`, `${p.capacity ?? '?'}%${p.status ? `, ${p.status}` : ''}`]
              : [`Alimentazione ${p.name}`, p.online ? 'collegata' : 'scollegata'])),
            !sn.fans.length && sn.temps.length && ['Ventole', 'nessun sensore leggibile'],
            hw.board && ['Scheda madre', hw.board],
            hw.bios && ['BIOS', hw.bios],
          ]))
          who.update()
        },
        destroy: () => { chart.destroy(); temp.destroy() },
      }
    },

    ram() {
      const comp = h('div.srv-comp')
      const chart = ramChart({ height: 132, table: { cols: [{ key: 'mem', label: 'In uso', fmt: size }, { key: 'mem', label: 'Massimo', fmt: size, peak: true }] } })
      const details = h('dl.facts.srv-facts')
      const who = consumers({ title: 'Chi usa la RAM', key: 'mem' })
      const el = h('div.srv-page', null, section('Adesso', [comp]), section('Ultima ora', [chart.el]),
        h('div.srv-cols', null, section('Dettaglio', [details]), who.el))
      return {
        el,
        update() {
          const m = v.now?.mem
          if (!m) return
          composition(comp, [
            { label: 'Programmi', value: m.used, cls: 'a' },
            { label: 'Cache recuperabile', value: m.cache, cls: 'b' },
            { label: 'Libera', value: m.free, cls: 'c' },
          ], m.total)
          chart.update(v.hist)
          details.replaceChildren(...facts([
            ['Swap', m.swapTotal ? `${size(m.swapUsed)} usati su ${size(m.swapTotal)}` : 'Nessuno: quando la RAM finisce, il kernel chiude il processo più pesante.'],
            ['Memoria condivisa', size(m.shmem)],
            v.now.psi.mem !== null && ['In attesa di memoria', `${pct(v.now.psi.mem)} del tempo, ultimi 10 secondi`],
          ]))
          who.update()
        },
        destroy: () => chart.destroy(),
      }
    },

    disco() {
      const fsBox = h('div.srv-list.srv-fs')
      const chart = diskChart({ height: 132, table: { cols: [{ key: 'wr', label: 'Scritti', fmt: rate }, { key: 'rd', label: 'Letti', fmt: rate }] } })
      const details = h('dl.facts.srv-facts')
      const who = consumers({ title: 'Chi usa il disco', key: 'io', groupsOnly: true })
      const el = h('div.srv-page', null, section('Spazio', [fsBox]), section('Ultima ora', [chart.el]),
        h('div.srv-cols', null, section('Dettaglio', [details]), who.el))
      let fsSig = ''
      return {
        el,
        update() {
          const sig = JSON.stringify(v.fs)
          if (sig !== fsSig) {
            fsSig = sig
            fsBox.replaceChildren(...v.fs.map((f) => {
              const share = f.size ? (f.used / f.size) * 100 : 0
              return h(`button.row.srv-row${share >= 90 ? '.full' : ''}`, {
                type: 'button', title: `Apri ${f.mount}`, on: { click: () => go({ page: 'folder', path: f.mount, file: null }) },
              },
              h('span.row-m', null, icon('disk', 'ic'), h('span.dot')),
              h('span.row-c', null, h('span.row-n.mono', null, f.mount),
                h('span.row-meta', null, `${size(f.avail)} liberi su ${size(f.size)} · ${pct(share)} usato · ${f.type}`)),
              h('span.row-x', null, h('span.row-size', null, pct(share)), h('span.w', null, h('i', { style: `width:${Math.max(2, share).toFixed(1)}%` }))))
            }))
          }
          chart.update(v.hist)
          const d = v.now?.disk
          if (d) {
            details.replaceChildren(...facts([
              ...(v.host.disks?.length ? v.host.disks.map((x) => [`Disco ${x.name}`, diskText(x)]) : [['Disco', d.disks.join(', ') || 'nessuno', 'mono']]),
              ['Occupato', `${pct(d.busy)} del tempo`],
              ['Letti dall\'avvio', size(d.rdTotal)],
              ['Scritti dall\'avvio', size(d.wrTotal)],
              v.now.psi.io !== null && ['In attesa del disco', `${pct(v.now.psi.io)} del tempo, ultimi 10 secondi`],
            ]))
          }
          who.update()
        },
        destroy: () => chart.destroy(),
      }
    },

    rete() {
      const chart = netChart({ height: 132, table: { cols: [{ key: 'tx', label: 'Inviati', fmt: rate }, { key: 'rx', label: 'Ricevuti', fmt: rate }] } })
      const details = h('dl.facts.srv-facts')
      const el = h('div.srv-page', null, section('Ultima ora', [chart.el]), section('Dettaglio', [details]))
      return {
        el,
        update() {
          chart.update(v.hist)
          const n = v.now?.net
          if (!n) return
          details.replaceChildren(...facts([
            ['Scheda di rete', n.nics.join(', ') || 'nessuna', 'mono'],
            ...(v.net?.addrs || []).map((a) => [a.family === 'IPv6' ? 'Indirizzo IPv6' : 'Indirizzo', a.address, 'mono']),
            ['Ricevuti dall\'avvio', size(n.rxTotal)],
            ['Inviati dall\'avvio', size(n.txTotal)],
            v.net && ['Connessioni TCP', `${number(v.net.tcp.established)} aperte, ${number(v.net.tcp.listen)} porte in ascolto`],
          ]))
        },
        destroy: () => chart.destroy(),
      }
    },

    processi() {
      const input = h('input', {
        type: 'search', placeholder: 'Nome, utente o comando', value: ui.filter, 'aria-label': 'Filtra per nome, utente o comando',
        autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterKeyHint: 'search',
        on: { input: () => { ui.filter = input.value.trim(); clear.hidden = !input.value; update() } },
      })
      const clear = h('button.tb-clear', {
        type: 'button', 'aria-label': 'Cancella filtro', hidden: !ui.filter,
        on: { click: () => { input.value = ''; ui.filter = ''; clear.hidden = true; update(); input.focus() } },
      }, icon('close'))
      const sortBtn = h('button.tb-sort', { type: 'button', on: { click: sortMenu } })
      const tb = h('div.tb.srv-tb', null, h('label.tb-filter', null, icon('search'), input, clear), sortBtn)
      const segCtl = seg(() => rebuild())
      const chips = h('div.srv-chips')
      const box = h('div')
      const note = h('p.srv-note')
      let list = null
      const el = h('div.srv-page.srv-procs', null, tb, h('div.srv-seg-row', null, segCtl.el, chips), box, note)

      function rebuild() {
        list = liveList({
          kind: ui.mode, sortKey: () => ui.sort[ui.mode], metric: () => (ui.sort[ui.mode] === 'cpu' ? 'cpu' : ui.sort[ui.mode] === 'io' ? 'io' : 'mem'),
          empty: () => (ui.filter || ui.only
            ? h('div.empty', null, icon('search'), h('h2', null, ui.only ? 'Nessun problema adesso' : `Niente che contenga «${ui.filter}»`),
              h('p', null, ui.only ? 'Servizi e container in errore compaiono qui.' : 'Il filtro guarda nome, utente, comando e servizio.'),
              h('div.acts', null, h('button.btn', { type: 'button', on: { click: () => { ui.filter = ''; ui.only = null; input.value = ''; clear.hidden = true; update() } } }, 'Mostra tutto')))
            : h('p.srv-note', null, 'Niente da mostrare.')),
        })
        box.replaceChildren(list.el)
        update()
      }

      function sortMenu() {
        const labels = ui.mode === 'groups' ? GROUP_SORT : PROC_SORT
        menu({ title: 'Ordina per', items: Object.entries(labels).map(([key, label]) => ({
          icon: ui.sort[ui.mode] === key ? 'check' : 'sort', label, on: ui.sort[ui.mode] === key,
          action: () => {
            ui.sort[ui.mode] = key
            rebuild()
          },
        })) })
      }

      function update() {
        segCtl.draw()
        const key = ui.sort[ui.mode]
        const labels = ui.mode === 'groups' ? GROUP_SORT : PROC_SORT
        sortBtn.setAttribute('aria-label', `Ordina per ${labels[key]}`)
        if (sortBtn.dataset.key !== `${ui.mode}:${key}`) {
          sortBtn.dataset.key = `${ui.mode}:${key}`
          sortBtn.replaceChildren(labels[key], icon('sort'))
        }
        const chipSig = `${ui.only}|${ui.mode === 'procs' ? ui.group?.id : ''}`
        if (chips.dataset.sig !== chipSig) {
          chips.dataset.sig = chipSig
          chips.replaceChildren(...[
            ui.only && h('button.chip', { type: 'button', 'aria-label': 'Togli il filtro: solo con problemi', on: { click: () => { ui.only = null; update() } } }, 'Solo con problemi', icon('close')),
            ui.group && ui.mode === 'procs' && h('button.chip', { type: 'button', 'aria-label': `Togli il filtro: in ${ui.group.name}`, on: { click: () => { ui.group = null; update() } } }, `In ${ui.group.name}`, icon('close')),
          ].filter(Boolean))
        }
        let items = ui.mode === 'groups' ? v.groups : procList()
        if (items) {
          const q = ui.filter.toLowerCase()
          if (ui.mode === 'groups') {
            if (ui.only) items = items.filter(sick)
            if (q) items = items.filter((g) => [g.name, g.unit, g.desc, g.where, g.container?.image, g.container?.project].some((s) => s?.toLowerCase().includes(q)))
          } else {
            if (ui.group) items = items.filter((p) => p.g === ui.group.id)
            if (q) items = items.filter((p) => [p.name, p.user, p.cmd, groupName(p.g), String(p.pid)].some((s) => s?.toLowerCase().includes(q)))
          }
        }
        list.update(items)
        const notes = []
        if (ui.mode === 'procs' && v.procs) notes.push(`Non elencati: ${number(v.kernel)} thread del kernel.`)
        if (ui.mode === 'groups' && v.dockerNote) notes.push(v.dockerNote)
        if (ui.mode === 'procs' && v.procs) notes.push('Le percentuali di CPU sono sul totale dei core.')
        setText(note, notes.join(' '))
      }

      rebuild()
      return { el, update }
    },
  }

  function meters(el, items) {
    if (el.children.length !== items.length) {
      el.replaceChildren(...items.map(() => h('div.srv-meter', null, h('span.srv-meter-k'), h('span.srv-meter-bar', null, h('i')), h('span.srv-meter-v'))))
    }
    items.forEach(([k, val], i) => {
      const row = el.children[i]
      setText(row.children[0], k)
      row.children[1].firstChild.style.width = `${Math.min(100, Math.max(0, val)).toFixed(1)}%`
      row.classList.toggle('hot', val >= 90)
      setText(row.children[2], pct(val))
      row.setAttribute('aria-label', `Core ${k}: ${pct(val)}`)
    })
  }

  function composition(el, parts, total) {
    if (!el.firstChild) {
      el.append(h('div.srv-comp-bar', { role: 'img' }, parts.map((p) => h(`i.${p.cls}`))), h('ul.srv-legend', null, parts.map((p) => h('li', null, h(`i.sw.${p.cls}`), h('span.k'), h('b')))))
    }
    const bar = el.firstChild
    parts.forEach((p, i) => {
      bar.children[i].style.flexGrow = String(Math.max(0, p.value / total))
      const li = el.lastChild.children[i]
      setText(li.children[1], p.label)
      setText(li.children[2], size(p.value))
    })
    bar.setAttribute('aria-label', parts.map((p) => `${p.label} ${size(p.value)}`).join(', '))
  }

  // ---------- item sheets ----------
  function sheetRow(label, valueNode, cls) {
    return [h('dt', null, label), h(`dd${cls ? '.' + cls : ''}`, null, valueNode)]
  }

  function openFolderLink(p) {
    return linkBtn(tildify(p, state.me.home), () => {
      close?.()
      go({ page: 'folder', path: p, file: null })
    })
  }

  let close = null
  function sheetShell(title, subtitle, mono) {
    const body = h('div.sheet-bd.pad.srv-sheet', null, h('div.fv-loading', { 'aria-hidden': 'true' }, ...[62, 44, 70, 38].map((w) => h('i', { style: `width:${w}%` }))))
    const footer = h('footer.sheet-ft')
    ui.sheet++
    // A <dialog> reports its close a moment later, possibly after the next sheet opened.
    const s = openSheet({ title, subtitle, mono, body, footer, wide: true, onClose: () => {
      ui.sheet--
      if (close === s.close) close = null
    } })
    close = s.close
    return { body, footer, close: s.close }
  }

  async function openGroup(g) {
    const subtitle = g.kind === 'container' ? g.container?.image : g.desc || g.where || g.unit
    const { body, footer, close: done } = sheetShell(g.name, subtitle, g.kind === 'container')
    let d
    try {
      d = g.mem === null ? g : await api.sysGroup(g.id)
    } catch (err) {
      body.replaceChildren(h('p.err', null, err.message))
      return
    }
    const now = Date.now()
    const rows = []
    const c = d.container
    if (c) {
      const ins = d.inspect
      const health = { healthy: 'sano', unhealthy: 'non in salute', starting: 'in avvio' }[c.health]
      rows.push(sheetRow('Stato', c.state === 'running'
        ? [`in esecuzione${ins?.startedAt ? ` da ${duration(now - ins.startedAt)}` : ''}`, health ? h(c.health === 'unhealthy' ? 'span.bad' : 'span', null, `, ${health}`) : '']
        : c.state === 'restarting' ? h('span.bad', null, 'si riavvia di continuo')
          : `fermo${c.exitCode ? `, uscito con codice ${c.exitCode}` : ''}`))
      if (ins?.oomKilled) rows.push(sheetRow('Ultima chiusura', h('span.bad', null, 'finita la memoria (OOM)')))
    } else if (d.unitInfo) {
      const u = d.unitInfo
      rows.push(sheetRow('Stato', u.active === 'failed' ? h('span.bad', null, 'in errore')
        : u.active === 'active' ? `attivo${u.since ? ` da ${duration(now - u.since)}` : ''}` : `${u.active}, ${u.sub}`))
    } else if (g.failed) {
      rows.push(sheetRow('Stato', h('span.bad', null, 'in errore')))
    } else if (d.where) {
      rows.push(sheetRow('Dove', d.where))
      if (d.dir) rows.push(sheetRow('Cartella', openFolderLink(d.dir), 'mono'))
    }
    if (d.mem !== null) {
      rows.push(sheetRow('RAM', `${size(d.mem)}${d.unitInfo?.memoryMax ? ` su un limite di ${size(d.unitInfo.memoryMax)}` : ''}`))
      rows.push(sheetRow('CPU', pct(d.cpu)))
      rows.push(sheetRow('Processi', number(d.pids ?? d.procs?.length ?? 0)))
      if (io(d)) rows.push(sheetRow('Disco', `scritti ${rate(d.wr)} · letti ${rate(d.rd)}`))
    }
    if (d.unitInfo?.user) rows.push(sheetRow('Utente', d.unitInfo.user))
    if (c?.dir) rows.push(sheetRow('Progetto', openFolderLink(c.dir), 'mono'))
    if (c?.ports?.length) rows.push(sheetRow('Porte', c.ports.join(', '), 'mono'))
    if (d.inspect?.restartCount) rows.push(sheetRow('Riavvii', `${number(d.inspect.restartCount)} (regola: ${d.inspect.restartPolicy})`))
    if (d.unitInfo?.restarts) rows.push(sheetRow('Riavvii', number(d.unitInfo.restarts)))
    if (d.unitInfo?.file) {
      rows.push(sheetRow('Unità', linkBtn(d.unitInfo.file, () => {
        done()
        go({ page: 'folder', path: dirname(d.unitInfo.file), file: d.unitInfo.file })
      }), 'mono'))
    }
    if (d.unitInfo?.dir) rows.push(sheetRow('Cartella', openFolderLink(d.unitInfo.dir), 'mono'))

    const kids = [h('dl.facts', null, ...rows.flat())]
    if (d.procs?.length) {
      const showAll = () => {
        done()
        ui.mode = 'procs'
        ui.group = { id: g.id, name: g.name }
        ui.filter = ''
        if (ui.tab === 'processi') showTab('processi')
        else pick('processi')
      }
      kids.push(h('div.srv-sheet-hd', null, h('h3.srv-sheet-h', null, d.procs.length === 1 ? 'Il suo processo' : 'I suoi processi, i più pesanti'),
        (d.pids || 0) > Math.min(6, d.procs.length) ? moreBtn(`Tutti e ${number(d.pids)}`, showAll) : null),
      h('div.srv-mini', null, d.procs.slice(0, 6).map((p) => h('button.mi', { type: 'button', on: { click: () => { done(); openProc(p) } } },
        h('span.mi-l', null, p.name), h('span.mi-h', null, `${size(p.mem)} · PID ${p.pid}`)))))
    }
    if (g.kind === 'service' && !c) {
      kids.push(h('p.hint', null, 'Per riavviarlo serve root, che Filebox non ha. Da SSH: ', h('code', null, `sudo systemctl restart ${g.name}`)))
    }
    if (c?.gate) kids.push(h('p.hint', null, 'Da qui passa il login di Filebox, deemix e musica: fermarlo ti chiuderebbe fuori. Riavviarlo invece è sicuro.'))
    body.replaceChildren(...kids)

    const btns = []
    if (c && c.state === 'running') {
      btns.push(h('button.btn', { type: 'button', on: { click: () => { done(); containerDo(g, 'restart') } } }, icon('restore'), 'Riavvia'))
      btns.push(h('button.btn.danger', { type: 'button', disabled: c.gate, on: { click: () => { done(); containerDo(g, 'stop') } } }, icon('stop'), 'Ferma'))
    } else if (c && c.state !== 'restarting') {
      btns.push(h('button.btn.primary', { type: 'button', on: { click: () => { done(); containerDo(g, 'start') } } }, icon('play'), 'Avvia'))
    }
    footer.replaceChildren(...btns)
    footer.hidden = !btns.length
  }

  async function openProc(p) {
    const { body, footer, close: done } = sheetShell(p.name, p.cmd, true)
    let d
    try {
      d = await api.sysProc(p.pid, p.start)
    } catch (err) {
      body.replaceChildren(h('p.err', null, err.message))
      return
    }
    const sub = body.closest('dialog').querySelector('.sheet-hd p')
    if (sub && d.cmd) sub.textContent = d.cmd
    const cores = v.host?.cores || 1
    const rows = [
      sheetRow('PID', `${p.pid}, figlio di ${p.ppid}`),
      sheetRow('Utente', p.user),
      sheetRow('Stato', PROC_STATE[p.state] || p.state),
      sheetRow('RAM', `${size(p.mem)}${d.swap ? `, più ${size(d.swap)} in swap` : ''}`),
      sheetRow('CPU', p.cpu >= 1 ? `${pct(p.cpu)}, circa ${(p.cpu * cores / 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })} core` : pct(p.cpu)),
      sheetRow('Thread', number(p.threads)),
      sheetRow('Avviato', `${date(p.start)}, ${duration(Date.now() - p.start)} fa`),
      sheetRow('Gruppo', linkBtn(groupName(p.g), () => {
        done()
        const g = v.groups?.find((x) => x.id === p.g)
        openGroup(g || { id: p.g, name: groupName(p.g), kind: groupKind(p.g), mem: 0 })
      })),
      d.cwd && sheetRow('Cartella', openFolderLink(d.cwd), 'mono'),
      d.exe && sheetRow('Programma', d.exe, 'mono'),
      d.fds !== null && sheetRow('File aperti', number(d.fds)),
    ].filter(Boolean)
    const kids = [h('dl.facts', null, ...rows.flat()),
      h('div.srv-sheet-acts', null, h('button.btn.ghost', { type: 'button', on: { click: () => copyPath(d.cmd || p.cmd) } }, icon('copy'), 'Copia comando'))]
    if (d.self) kids.push(h('p.hint', null, 'È Filebox stesso: da qui non si può chiudere. Da SSH: ', h('code', null, 'sudo systemctl restart filebox')))
    else if (!d.mine) kids.push(h('p.hint', null, `Appartiene a ${p.user}: Filebox gira come ubuntu e può chiudere solo i processi di ubuntu.`))
    body.replaceChildren(...kids)
    // SIGTERM is the action; SIGKILL stays a quieter last resort beside it.
    const btns = d.mine && !d.self ? [
      h('button.btn.ghost.risky', { type: 'button', on: { click: () => { done(); terminate(p, 'KILL') } } }, 'Forza la chiusura'),
      h('button.btn.danger', { type: 'button', on: { click: () => { done(); terminate(p, 'TERM') } } }, 'Termina'),
    ] : []
    footer.replaceChildren(...btns)
    footer.hidden = !btns.length
  }

  async function terminate(p, signal) {
    const kill = signal === 'KILL'
    const ok = await confirm({
      title: kill ? `Forzare la chiusura di ${p.name}?` : `Terminare ${p.name}?`,
      message: kill
        ? `Il processo ${p.pid} viene chiuso subito (SIGKILL): quello che non ha salvato va perso.`
        : `Il processo ${p.pid} riceve SIGTERM e può chiudersi da solo, salvando quello che serve.`,
      confirm: kill ? 'Forza la chiusura' : 'Termina', danger: true,
    })
    if (!ok) return
    try {
      await api.signal(p.pid, p.start, signal)
      ending.set(p.pid, { at: Date.now(), start: p.start, name: p.name, warned: kill, proc: p })
      toast(kill ? `${p.name} chiuso.` : `Chiesto a ${p.name} di chiudersi.`)
      view?.update()
      poll()
    } catch (err) {
      toastError(err)
    }
  }

  async function containerDo(g, action) {
    const name = g.name
    if (action !== 'start') {
      const ok = await confirm({
        title: action === 'stop' ? `Fermare ${name}?` : `Riavviare ${name}?`,
        message: action === 'stop'
          ? 'Resta fermo finché non lo riavvii, da qui o da SSH. Docker aspetta fino a 10 secondi che si chiuda da solo.'
          : `Si ferma e riparte: per qualche secondo non risponde.${g.container?.gate ? ' Nel frattempo non funziona il login di Filebox, deemix e musica.' : ''}`,
        confirm: action === 'stop' ? 'Ferma' : 'Riavvia', danger: action === 'stop',
      })
      if (!ok) return
    }
    const t = toast(action === 'restart' ? `Riavvio ${name}…` : action === 'stop' ? `Fermo ${name}…` : `Avvio ${name}…`, { timeout: 0 })
    try {
      await api.container(g.container.id, action)
      t.close()
      toast(action === 'restart' ? `${name} riavviato.` : action === 'stop' ? `${name} fermato.` : `${name} avviato.`)
      poll()
    } catch (err) {
      t.close()
      toastError(err)
    }
  }

  // ---------- start ----------
  showTab(SERVER_TABS.includes(route.tab) ? route.tab : 'panoramica')
  renderStatus()
  poll()

  return {
    update(r) {
      if (r.tab !== ui.tab) showTab(r.tab)
    },
    destroy() {
      clearTimeout(timer)
      abort?.abort()
      view?.destroy?.()
      document.removeEventListener('visibilitychange', onVisible)
      tabsRo.disconnect()
      close?.()
    },
  }
}
