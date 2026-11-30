// Markdown preview: marked turns the text into HTML, then the HTML is parsed
// inert and rebuilt from an allowlist, so nothing in a file can run in the app.
import { Marked } from 'marked'
import { rawUrl } from './api.js'
import { dirname, resolveRef } from './format.js'
import { routeUrl, go } from './router.js'

const md = new Marked({ gfm: true, breaks: false })

const DROP = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'template', 'noscript', 'svg', 'math',
  'form', 'textarea', 'select', 'button', 'link', 'meta', 'title', 'head', 'base', 'audio', 'video', 'source', 'canvas', 'dialog'])
const KEEP = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i',
  'del', 's', 'ins', 'mark', 'sup', 'sub', 'kbd', 'a', 'img', 'hr', 'br', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'details', 'summary', 'dl', 'dt', 'dd', 'input', 'abbr', 'small', 'span', 'div'])
const ATTRS = {
  a: ['title'], img: ['alt', 'title', 'width', 'height'], ol: ['start'], th: ['align'], td: ['align'], code: ['class'],
  abbr: ['title'], details: ['open'],
}

const slug = (text) => text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

function clean(src, out, ctx) {
  for (const node of src.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      out.append(node.data)
      continue
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue
    const tag = node.localName
    if (DROP.has(tag)) continue
    if (!KEEP.has(tag)) {
      clean(node, out, ctx)
      continue
    }
    const el = document.createElement(tag)
    for (const a of ATTRS[tag] || []) if (node.hasAttribute(a)) el.setAttribute(a, node.getAttribute(a))
    if (tag === 'code' && !/^language-[\w+#.-]+$/.test(el.className)) el.removeAttribute('class')
    if (tag === 'input') {
      if (node.getAttribute('type') !== 'checkbox') continue
      el.type = 'checkbox'
      el.disabled = true
      if (node.hasAttribute('checked')) el.setAttribute('checked', '')
    }
    if (/^h[1-6]$/.test(tag)) {
      const base = slug(node.textContent)
      let id = base
      for (let n = 1; ctx.anchors.has(id); n++) id = `${base}-${n}`
      ctx.anchors.add(id)
      el.dataset.anchor = id
    }
    if (tag === 'a') link(node.getAttribute('href') || '', el, ctx)
    if (tag === 'img' && !image(node.getAttribute('src') || '', el, ctx)) {
      out.append(placeholder(node, ctx))
      continue
    }
    clean(node, el, ctx)
    out.append(el)
  }
}

function link(href, el, ctx) {
  href = href.trim()
  if (!href) return
  if (href.startsWith('#')) {
    el.href = href
    el.dataset.hash = href.slice(1)
  } else if (/^(https?|mailto|tel):/i.test(href)) {
    el.href = href
    el.target = '_blank'
    el.rel = 'noopener noreferrer'
  } else if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//')) {
    const target = resolveRef(ctx.dir, href)
    if (!target) return
    el.href = routeUrl({ page: 'folder', path: dirname(target), file: target })
    el.dataset.file = target
  }
}

// Only images on this server (or inline data) load: the app's CSP keeps
// remote ones out, so those become a link instead of a broken picture.
function image(src, el, ctx) {
  src = src.trim()
  if (/^data:image\//i.test(src)) el.src = src
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('//') && src) el.src = rawUrl(resolveRef(ctx.dir, src))
  else return false
  el.loading = 'lazy'
  el.decoding = 'async'
  return true
}

function placeholder(node, ctx) {
  const a = document.createElement('a')
  a.className = 'md-img-out'
  a.textContent = node.getAttribute('alt') || 'Immagine esterna'
  link(node.getAttribute('src') || '', a, ctx)
  return a
}

export function renderMarkdown(text, path) {
  const html = md.parse(text)
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html')
  const root = document.createElement('article')
  root.className = 'md'
  clean(doc.body, root, { dir: dirname(path), anchors: new Set() })
  root.addEventListener('click', (e) => {
    const a = e.target.closest('a')
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
    if (a.dataset.hash !== undefined) {
      e.preventDefault()
      const want = a.dataset.hash
      let id = want
      try {
        id = decodeURIComponent(want)
      } catch { /* as written */ }
      root.querySelector(`[data-anchor="${CSS.escape(id.toLowerCase())}"]`)?.scrollIntoView({ block: 'start' })
    } else if (a.dataset.file) {
      e.preventDefault()
      go({ page: 'folder', path: dirname(a.dataset.file), file: a.dataset.file })
    }
  })
  return root
}
