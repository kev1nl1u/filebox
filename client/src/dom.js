// Tiny hyperscript: h('div.row.focus', { role: 'option', on: { click } }, child, ...)
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (classes.length) el.className = classes.join(' ')
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue
      if (k === 'class') el.className = el.className ? `${el.className} ${v}` : v
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn)
      else if (k === 'style') el.style.cssText = v
      else if (k === 'dataset') Object.assign(el.dataset, v)
      else if (k === 'text') el.textContent = v
      else if (['hidden', 'disabled', 'checked', 'value', 'readOnly', 'tabIndex', 'type'].includes(k)) el[k] = v
      else el.setAttribute(k, v === true ? '' : v)
    }
  }
  append(el, children)
  return el
}

export function append(el, kids) {
  for (const c of kids) {
    if (c === null || c === undefined || c === false) continue
    if (Array.isArray(c)) append(el, c)
    else el.append(c instanceof Node ? c : String(c))
  }
  return el
}

const SVG = 'http://www.w3.org/2000/svg'

export function icon(name, cls) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('class', cls ? `i ${cls}` : 'i')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS(SVG, 'use')
  use.setAttribute('href', `#i-${name}`)
  svg.append(use)
  return svg
}

export const $ = (sel, root = document) => root.querySelector(sel)

export function debounce(fn, ms) {
  let t
  const wrapped = (...args) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
  wrapped.cancel = () => clearTimeout(t)
  return wrapped
}

export const isDesktop = () => matchMedia('(min-width: 900px)').matches
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform)

// Highlight `q` inside `text` with <mark>, safely.
export function marked(text, q) {
  if (!q) return text
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return text
  const frag = document.createDocumentFragment()
  frag.append(text.slice(0, i), h('mark', null, text.slice(i, i + q.length)), text.slice(i + q.length))
  return frag
}
