import { h, icon, isDesktop } from './dom.js'
import { injectSprite } from './icons.js'
import { api } from './api.js'
import { state, on, emit } from './state.js'
import { go, startRouter } from './router.js'
import { drafts } from './drafts.js'
import { toast } from './toast.js'
import { mountFolder } from './browser.js'
import { mountFile } from './fileview.js'
import { mountTrash, mountSearch, mountSettings, renderSidebar } from './pages.js'
import { mountServer } from './monitor.js'
import { setPrefs } from './prefs.js'
import { basename, dirname, inside } from './format.js'

const root = document.documentElement
const app = h('div.app', { dataset: { file: 'closed' } })
const side = h('aside.side', { 'aria-label': 'Luoghi' })
const paneMain = h('main.pane.pane-main')
const paneFile = h('section.pane.pane-file', { 'aria-label': 'File aperto' })
app.append(side, paneMain, paneFile)

let mainView = null
let mainKey = null
let fileView = null
let fileKey = null
let pendingAs = null

// ---------- appearance ----------
const dark = matchMedia('(prefers-color-scheme: dark)')
function applyLook() {
  const s = state.settings
  root.dataset.skin = s.skin
  root.dataset.mode = s.mode === 'auto' ? (dark.matches ? 'dark' : 'light') : s.mode
  try {
    localStorage.setItem('filebox-look', JSON.stringify({ skin: s.skin, mode: s.mode }))
  } catch { /* private mode */ }
  requestAnimationFrame(() => {
    const color = getComputedStyle(root).getPropertyValue('--theme-color').trim()
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
  })
}
dark.addEventListener('change', () => state.settings?.mode === 'auto' && applyLook())

// ---------- routing ----------
function openEntry(entry, as) {
  pendingAs = as || null
  const r = state.route
  const path = r?.page === 'folder' ? r.path : dirname(entry.path)
  const next = r?.page === 'search' ? { ...r, file: entry.path } : { page: 'folder', path, file: entry.path }
  if (fileKey === entry.path && pendingAs) {
    fileView?.reload(pendingAs)
    pendingAs = null
    return
  }
  go(next, { state: { fromList: true } })
}

function closeFile() {
  if (history.state?.fromList) history.back()
  else go({ ...state.route, file: null }, { replace: true })
}

function emptyFilePane() {
  return h('div.fv-empty', null, h('div', null, icon('file'), h('p', null, 'Apri un file dalla lista per leggerlo o modificarlo qui.')))
}

function onRoute(r) {
  const prev = state.route
  state.route = r
  const key = r.page === 'folder' ? `folder:${r.path}` : r.page === 'search' ? `search:${r.path}:${r.q}` : r.page
  if (key === mainKey && r.page === 'server') mainView.update(r)
  if (key !== mainKey) {
    mainView?.destroy()
    state.folder = null
    if (r.page === 'folder') {
      mainView = mountFolder(paneMain, r.path, {
        openEntry, from: prev?.page === 'folder' ? prev.path : null, arrive: prev?.page === 'folder',
      })
      setPrefs({ lastPath: r.path }, { quiet: true })
    } else if (r.page === 'trash') mainView = mountTrash(paneMain)
    else if (r.page === 'settings') mainView = mountSettings(paneMain)
    else if (r.page === 'server') mainView = mountServer(paneMain, r)
    else if (r.page === 'search') mainView = mountSearch(paneMain, r, { openEntry })
    mainKey = key
  }

  const file = r.page === 'folder' || r.page === 'search' ? r.file || null : null
  if (file !== fileKey) {
    fileView?.destroy()
    fileView = null
    if (file) fileView = mountFile(paneFile, file, { as: pendingAs, onClose: closeFile })
    else paneFile.replaceChildren(emptyFilePane())
    fileKey = file
  } else if (file && pendingAs) {
    fileView?.reload(pendingAs)
  }
  pendingAs = null
  app.dataset.file = file ? 'open' : 'closed'
  app.dataset.page = r.page
  paneMain.inert = Boolean(file) && !isDesktop()
  document.title = file ? `${basename(file)} · Filebox`
    : r.page === 'folder' ? `${basename(r.path) || '/'} · Filebox`
      : r.page === 'trash' ? 'Cestino · Filebox' : r.page === 'settings' ? 'Impostazioni · Filebox'
        : r.page === 'server' ? 'Server · Filebox' : `«${r.q}» · Filebox`
}
addEventListener('resize', () => {
  paneMain.inert = app.dataset.file === 'open' && !isDesktop()
})

// Open files and drafts follow renames and moves; trashed files close.
on('moved', async (pairs) => {
  for (const { from, to } of pairs) {
    for (const p of [...state.drafts]) {
      if (!inside(p, from)) continue
      const np = to + p.slice(from.length)
      const d = await drafts.get(p)
      if (d) await drafts.put({ ...d, path: np })
      await drafts.del(p)
      state.drafts.delete(p)
      state.drafts.add(np)
    }
    if (fileKey && inside(fileKey, from)) {
      const np = to + fileKey.slice(from.length)
      const r = state.route
      go({ ...r, path: r.page === 'folder' && r.path === dirname(fileKey) ? dirname(np) : r.path, file: np }, { replace: true })
    }
  }
  emit('drafts')
})

on('trashed', async (paths) => {
  for (const p of [...state.drafts]) {
    if (paths.some((t) => inside(p, t))) {
      await drafts.del(p)
      state.drafts.delete(p)
    }
  }
  emit('drafts')
  if (fileKey && paths.some((t) => inside(fileKey, t))) go({ ...state.route, file: null }, { replace: true })
})

on('settings', (patch) => {
  if ('skin' in patch || 'mode' in patch) applyLook()
})

// ---------- network and session ----------
let netbar = null
on('net', (kind) => {
  if (kind === 'ok') {
    netbar?.remove()
    netbar = null
    return
  }
  netbar?.remove()
  netbar = kind === 'session'
    ? h('div.netbar', { role: 'alert' }, h('span', null, 'Sessione Google scaduta. Le modifiche aperte restano in bozza.'),
      h('button.btn', { type: 'button', on: { click: () => location.reload() } }, 'Accedi di nuovo'))
    : h('div.netbar', { role: 'alert' }, h('span', null, 'Server non raggiungibile. Le modifiche aperte restano in bozza.'),
      h('button.btn', { type: 'button', on: { click: () => emit('refresh') } }, 'Riprova'))
  document.body.append(netbar)
})
addEventListener('offline', () => emit('net', 'offline'))
addEventListener('online', () => emit('refresh'))
addEventListener('pagehide', () => fileView?.flush())
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') fileView?.flush()
})

// ---------- service worker ----------
function registerWorker() {
  if (!('serviceWorker' in navigator)) return
  const hadController = Boolean(navigator.serviceWorker.controller)
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    const offer = (worker) => toast('È pronta una nuova versione di Filebox.', {
      timeout: 0, action: { label: 'Aggiorna', onClick: () => worker.postMessage('skipWaiting') },
    })
    if (reg.waiting && hadController) offer(reg.waiting)
    reg.addEventListener('updatefound', () => {
      const w = reg.installing
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w)
      })
    })
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000)
  }).catch(() => {})
  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return
    reloading = true
    fileView?.flush()
    location.reload()
  })
}

// ---------- boot ----------
async function boot() {
  injectSprite()
  document.body.append(app)
  paneMain.append(h('div.fv-loading', { 'aria-hidden': 'true' }, ...[54, 70, 42, 63].map((w) => h('i', { style: `width:${w}%` }))))
  try {
    const [me, settings, keys] = await Promise.all([api.me(), api.settings(), drafts.keys()])
    state.me = me
    state.settings = settings
    state.drafts = keys
  } catch (err) {
    paneMain.replaceChildren(h('div.empty', null, icon('alert'), h('h2', null, 'Filebox non risponde'), h('p', null, err.message),
      h('div.acts', null, h('button.btn.primary', { type: 'button', on: { click: () => location.reload() } }, 'Riprova'))))
    return
  }
  applyLook()
  renderSidebar(side)
  on('route', onRoute)
  startRouter(() => ({ page: 'folder', path: state.settings.lastPath || state.me.home, file: null }))
  registerWorker()
}

boot()
