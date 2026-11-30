import { emit } from './state.js'
import { dirname } from './format.js'

// URLs: /b/<folder>, /e/<file>, /trash, /settings, /search?in=<folder>&q=<text>, /server[/<tab>]
const encodePath = (p) => p.split('/').filter(Boolean).map(encodeURIComponent).join('/')
const decodePath = (rest) => '/' + rest.split('/').filter(Boolean).map(decodeURIComponent).join('/')
export const SERVER_TABS = ['panoramica', 'cpu', 'ram', 'disco', 'rete', 'processi']

export function routeUrl(r) {
  switch (r.page) {
    case 'trash': return '/trash'
    case 'settings': return '/settings'
    case 'server': return r.tab && r.tab !== 'panoramica' ? `/server/${r.tab}` : '/server'
    case 'search': return `/search?in=${encodeURIComponent(r.path)}&q=${encodeURIComponent(r.q)}${r.file ? `&f=${encodeURIComponent(r.file)}` : ''}`
    default:
      if (!r.file) return `/b/${encodePath(r.path)}`
      // On desktop a file can stay open while another folder is browsed.
      if (dirname(r.file) === r.path) return `/e/${encodePath(r.file)}`
      return `/b/${encodePath(r.path)}?f=${encodeURIComponent(r.file)}`
  }
}

export function parseUrl(loc = location) {
  const p = loc.pathname
  try {
    if (p.startsWith('/e/')) {
      const file = decodePath(p.slice(3))
      return { page: 'folder', path: dirname(file), file }
    }
    if (p === '/b' || p.startsWith('/b/')) {
      const f = new URLSearchParams(loc.search).get('f')
      return { page: 'folder', path: decodePath(p.slice(2)), file: f && f.startsWith('/') ? f : null }
    }
    if (p === '/trash') return { page: 'trash' }
    if (p === '/settings') return { page: 'settings' }
    if (p === '/server' || p.startsWith('/server/')) {
      const tab = p.slice(8)
      return { page: 'server', tab: SERVER_TABS.includes(tab) ? tab : 'panoramica' }
    }
    if (p === '/search') {
      const q = new URLSearchParams(loc.search)
      const f = q.get('f')
      return { page: 'search', path: q.get('in') || '/', q: q.get('q') || '', file: f && f.startsWith('/') ? f : null }
    }
  } catch { /* malformed escape: fall back */ }
  return null
}

export function go(route, { replace = false, state = null } = {}) {
  const url = routeUrl(route)
  if (replace) history.replaceState(state, '', url)
  else if (url !== location.pathname + location.search) history.pushState(state, '', url)
  emit('route', route)
}

export function startRouter(fallback) {
  addEventListener('popstate', () => emit('route', parseUrl() || fallback()))
  const r = parseUrl() || fallback()
  history.replaceState(null, '', routeUrl(r))
  emit('route', r)
}
