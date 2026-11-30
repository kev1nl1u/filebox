import { h, icon, marked, debounce } from './dom.js'
import { api } from './api.js'
import { size, number } from './format.js'
import { toastError } from './toast.js'

const ERR = /\b(error|err|fatal|failed|failure|exception|panic|critical|crit|emerg|traceback)\b/i
const WARN = /\b(warn|warning|deprecated)\b/i
const STEP = 256 * 1024
const MAX_CHARS = 6 * 1024 * 1024
const enc = new TextEncoder()

// Logs open at their end. Earlier chunks load on demand, "Segui" appends what the
// file gains, and the filter keeps only matching lines, like grep.
export function mountTail(body, { path, wrap, onStatus }) {
  const s = { start: 0, end: 0, size: 0, text: '', following: false, filter: '', partial: false, partialShown: false, timer: 0, shown: 0 }
  const count = h('span.count', { 'aria-live': 'polite' })
  const input = h('input', {
    type: 'search', placeholder: 'Filtra righe', 'aria-label': 'Filtra righe del log', enterkeyhint: 'search',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    on: { input: debounce(() => {
      s.filter = input.value.trim()
      renderAll()
      scrollBottom()
    }, 150) },
  })
  const bar = h('div.tail-bar', null, h('label.tb-filter', null, icon('search'), input), count)
  const earlier = h('button.btn', { type: 'button', on: { click: loadEarlier } }, icon('up'), 'Carica righe precedenti')
  const info = h('span')
  const top = h('div.tail-top', null, earlier, info)
  const lines = h('div.tail-lines')
  const scroller = h(`div.tail${wrap ? '.wrap' : ''}`, { tabIndex: 0, 'aria-label': `Log ${path}` }, top, lines)
  const jump = h('button.btn.primary.tail-jump', { type: 'button', hidden: true, on: { click: scrollBottom } }, icon('follow'), 'Fine')
  body.replaceChildren(bar, scroller, jump)

  const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48
  scroller.addEventListener('scroll', () => {
    jump.hidden = nearBottom()
  }, { passive: true })

  function lineEl(text) {
    const d = document.createElement('div')
    d.className = ERR.test(text) ? 'tl err' : WARN.test(text) ? 'tl warn' : 'tl'
    if (s.filter) d.append(marked(text, s.filter))
    else d.textContent = text || '​'
    return d
  }

  function keep(text) {
    return !s.filter || text.toLowerCase().includes(s.filter.toLowerCase())
  }

  function renderAll() {
    const parts = s.text.split('\n')
    s.partial = s.text.length > 0 && !s.text.endsWith('\n')
    if (!s.partial) parts.pop()
    const frag = document.createDocumentFragment()
    let shown = 0
    for (const p of parts) {
      if (!keep(p)) continue
      frag.append(lineEl(p))
      shown++
    }
    lines.replaceChildren(frag)
    s.shown = shown
    s.partialShown = s.partial && keep(parts[parts.length - 1])
    updateInfo()
  }

  function appendText(chunk) {
    if (!chunk) return
    const stick = nearBottom()
    // The last line may still have been half written: complete it first.
    const pending = s.partial ? s.text.slice(s.text.lastIndexOf('\n') + 1) : null
    s.text += chunk
    const parts = chunk.split('\n')
    if (pending !== null) {
      if (s.partialShown && lines.lastChild) {
        lines.lastChild.remove()
        s.shown--
      }
      parts[0] = pending + parts[0]
    }
    s.partial = !chunk.endsWith('\n')
    if (!s.partial) parts.pop()
    s.partialShown = false
    const frag = document.createDocumentFragment()
    parts.forEach((p, i) => {
      if (!keep(p)) return
      frag.append(lineEl(p))
      s.shown++
      if (i === parts.length - 1) s.partialShown = s.partial
    })
    lines.append(frag)
    trim()
    updateInfo()
    if (stick) scrollBottom()
  }

  // Bound memory while following a busy log: drop the oldest text.
  function trim() {
    if (s.text.length <= MAX_CHARS) return
    const cut = s.text.indexOf('\n', s.text.length - MAX_CHARS)
    if (cut < 0) return
    s.start += enc.encode(s.text.slice(0, cut + 1)).length
    s.text = s.text.slice(cut + 1)
    renderAll()
  }

  function updateInfo() {
    earlier.hidden = s.start <= 0
    info.textContent = s.start > 0
      ? `Mostro gli ultimi ${size(s.end - s.start)} di ${size(s.size)}`
      : `File intero · ${size(s.size)}`
    count.textContent = s.filter ? `${number(s.shown)} righe` : ''
    onStatus?.(s)
  }

  function scrollBottom() {
    scroller.scrollTop = scroller.scrollHeight
    jump.hidden = true
  }

  async function loadEnd() {
    try {
      const r = await api.range(path, { align: true })
      Object.assign(s, { start: r.start, end: r.end, size: r.size, text: r.text })
      renderAll()
      requestAnimationFrame(scrollBottom)
    } catch (err) {
      toastError(err)
    }
  }

  async function loadEarlier() {
    earlier.disabled = true
    try {
      const r = await api.range(path, { start: Math.max(0, s.start - STEP), end: s.start, align: true })
      const before = scroller.scrollHeight
      s.text = r.text + s.text
      s.start = r.start
      renderAll()
      scroller.scrollTop += scroller.scrollHeight - before
    } catch (err) {
      toastError(err)
    } finally {
      earlier.disabled = false
    }
  }

  async function poll() {
    if (document.visibilityState !== 'visible') return
    try {
      const r = await api.range(path, { start: s.end })
      if (r.reset) {
        await loadEnd()
        return
      }
      if (r.start > s.end) appendText(`\n··· ${size(r.start - s.end)} saltati ···\n`)
      s.size = r.size
      s.end = r.end
      appendText(r.text)
    } catch (err) {
      setFollow(false)
      toastError(err)
    }
  }

  function setFollow(on) {
    s.following = on
    clearInterval(s.timer)
    if (on) {
      s.timer = setInterval(poll, 2000)
      poll()
      scrollBottom()
    }
    onStatus?.(s)
  }

  loadEnd()

  return {
    get following() { return s.following },
    toggleFollow: () => setFollow(!s.following),
    setWrap: (on) => scroller.classList.toggle('wrap', on),
    reload: loadEnd,
    focusFilter: () => input.focus(),
    destroy: () => clearInterval(s.timer),
  }
}
