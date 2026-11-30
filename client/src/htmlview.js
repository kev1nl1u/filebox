// HTML preview: the page is drawn in a sandboxed iframe with scripts off
// (no allow-scripts), so nothing in it runs. It keeps the app's origin only so
// the app can follow its links; the app's CSP, inherited by srcdoc, keeps
// remote resources out. Local images, styles and fonts are pointed at /api/raw.
import { rawUrl } from './api.js'
import { dirname, resolveRef, isLocalRef } from './format.js'
import { go } from './router.js'

const DROP = 'script, noscript, base, meta[http-equiv], iframe, frame, frameset, object, embed, portal, link:not([rel~="stylesheet" i])'
const URL_ATTRS = ['src', 'poster', 'data', 'background']
const MAX_CSS = 8

const raw = (dir, ref) => rawUrl(resolveRef(dir, ref))

// url(...) and @import inside a stylesheet are relative to that stylesheet.
function fixCss(css, dir) {
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, ref) => (isLocalRef(ref.trim()) && !ref.trim().startsWith('#') ? `url("${raw(dir, ref.trim())}")` : m))
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, ref) => (isLocalRef(ref) ? `@import url("${raw(dir, ref)}")` : m))
}

async function inlineStylesheet(link, dir) {
  const href = link.getAttribute('href') || ''
  if (!isLocalRef(href)) return link.remove()
  const file = resolveRef(dir, href)
  try {
    const res = await fetch(rawUrl(file), { credentials: 'same-origin' })
    if (!res.ok) throw new Error()
    const style = link.ownerDocument.createElement('style')
    if (link.media) style.media = link.media
    style.textContent = fixCss(await res.text(), dirname(file))
    link.replaceWith(style)
  } catch {
    link.remove()
  }
}

async function prepare(text, path) {
  const dir = dirname(path)
  const doc = new DOMParser().parseFromString(text, 'text/html')
  doc.querySelectorAll(DROP).forEach((el) => el.remove())
  for (const el of doc.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase()
      if (n.startsWith('on') || n === 'srcset' || n === 'formaction' || n === 'action' || n === 'xlink:href') el.removeAttribute(a.name)
      else if (/^\s*(javascript|vbscript|data:text\/html)/i.test(a.value) && n !== 'alt' && n !== 'title') el.removeAttribute(a.name)
    }
    for (const n of URL_ATTRS) {
      const v = el.getAttribute(n)?.trim()
      if (v && isLocalRef(v) && !(el.localName === 'a')) el.setAttribute(n, raw(dir, v))
    }
    if (el.hasAttribute('style')) el.setAttribute('style', fixCss(el.getAttribute('style'), dir))
  }
  for (const s of doc.querySelectorAll('style')) s.textContent = fixCss(s.textContent, dir)
  const links = [...doc.querySelectorAll('link')]
  await Promise.all(links.slice(0, MAX_CSS).map((l) => inlineStylesheet(l, dir)))
  links.slice(MAX_CSS).forEach((l) => l.remove())
  return '<!doctype html>' + doc.documentElement.outerHTML
}

function follow(a, doc, dir) {
  const href = (a.getAttribute('href') || '').trim()
  if (!href) return
  if (href.startsWith('#')) {
    let id = href.slice(1)
    try {
      id = decodeURIComponent(id)
    } catch { /* as written */ }
    ;(doc.getElementById(id) || doc.getElementsByName(id)[0])?.scrollIntoView({ block: 'start' })
  } else if (/^(https?|mailto|tel):/i.test(href)) {
    open(href, '_blank', 'noopener,noreferrer')
  } else if (isLocalRef(href)) {
    const file = resolveRef(dir, href)
    if (file) go({ page: 'folder', path: dirname(file), file })
  }
}

export async function renderHtml(text, path) {
  const frame = document.createElement('iframe')
  frame.className = 'html-view'
  frame.title = `Anteprima di ${path}`
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.srcdoc = await prepare(text, path)
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument
    if (!doc) return
    // Links never navigate the frame: the app decides where they go.
    doc.addEventListener('click', (e) => {
      const a = e.target.closest?.('a[href], area[href]')
      if (!a) return
      e.preventDefault()
      follow(a, doc, dirname(path))
    })
    doc.addEventListener('submit', (e) => e.preventDefault())
  })
  return frame
}
