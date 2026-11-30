import { h, icon } from './dom.js'
import { api, waitJob } from './api.js'
import { state, on } from './state.js'
import { header } from './header.js'
import { VList, renderRow } from './vlist.js'
import { go } from './router.js'
import { basename, dirname, size, ago, tildify, number } from './format.js'
import { menu, confirm } from './sheets.js'
import { toast, toastError } from './toast.js'
import { setPrefs } from './prefs.js'
import { drafts } from './drafts.js'
import * as A from './actions.js'

const backTo = (path) => ({
  label: basename(path) || '/', aria: `Torna a ${path}`,
  onClick: () => (history.length > 1 ? history.back() : go({ page: 'folder', path, file: null })),
})

// ---------- Trash ----------
export function mountTrash(pane) {
  const offs = []
  const info = h('p.trash-info')
  const scroller = h('div.list-scroll', { role: 'listbox', tabIndex: 0, 'aria-label': 'Elementi nel cestino' })
  const after = h('div')
  scroller.append(after)
  const ab = h('nav.ab', { 'aria-label': 'Azioni sul cestino' })
  const last = state.settings.lastPath || state.me.home
  pane.replaceChildren(header({ kind: 'page', title: 'Cestino', back: backTo(last) }), info, scroller, ab)
  let items = []
  const vl = new VList(scroller, {
    render: (it) => renderRow(
      { name: it.name, path: it.originalPath, type: it.type === 'link' ? 'file' : it.type, size: it.size, mtime: it.deletedAt, writable: true, link: undefined },
      { meta: `da ${tildify(dirname(it.originalPath), state.me.home)} · ${ago(it.deletedAt)}${it.size !== null ? ' · ' + size(it.size) : ''}` }),
    onClick: (i) => itemSheet(items[i]),
    onLong: (i) => itemSheet(items[i]),
  })

  async function load() {
    try {
      const res = await api.trashList()
      items = res.items
      info.textContent = items.length
        ? `${items.length === 1 ? '1 elemento' : `${number(items.length)} elementi`}. Restano ${res.retentionDays} giorni, poi vengono eliminati per sempre.`
        : `Gli elementi eliminati restano qui ${res.retentionDays} giorni.`
      vl.setItems(items, { keepScroll: true })
      after.replaceChildren(items.length ? '' : h('div.empty', null, icon('trash'), h('h2', null, 'Il cestino è vuoto'),
        h('p', null, 'Quando sposti qualcosa nel cestino lo ritrovi qui, pronto da ripristinare.')))
      ab.replaceChildren(h('button.ab-btn.danger', { type: 'button', disabled: !items.length, on: { click: emptyAll } }, icon('trash'), h('span.lbl', null, 'Svuota cestino')))
    } catch (err) {
      after.replaceChildren(h('div.empty', null, icon('alert'), h('h2', null, 'Non riesco a leggere il cestino'), h('p', null, err.message)))
    }
  }

  function itemSheet(it) {
    menu({ title: it.name, subtitle: it.originalPath, mono: true, items: [
      { icon: 'restore', label: 'Ripristina', action: () => restore(it) },
      { icon: 'folder', label: 'Apri la cartella di origine', action: () => go({ page: 'folder', path: dirname(it.originalPath), file: null }) },
      { sep: true },
      { icon: 'close', label: 'Elimina definitivamente', danger: true, action: () => purge([it]) },
    ] })
  }

  async function restore(it, mode = 'fail') {
    try {
      const r = await api.restore([it.id], mode)
      if (r.failed[0]?.code === 'exists') {
        const ok = await confirm({ title: 'Il posto è occupato', message: `${r.failed[0].message}. Ripristinare con un nome diverso?`, confirm: 'Ripristina accanto' })
        if (ok) return restore(it, 'rename')
        return
      }
      if (r.failed.length) throw new Error(r.failed[0].message)
      toast(`Ripristinato in ${tildify(r.done[0].path, state.me.home)}`, {
        action: { label: 'Apri', onClick: () => go({ page: 'folder', path: dirname(r.done[0].path), file: null }) },
      })
      load()
    } catch (err) {
      toastError(err)
    }
  }

  async function purge(list) {
    const ok = await confirm({ title: `Eliminare ${list.length === 1 ? list[0].name : `${list.length} elementi`} per sempre?`, message: 'Non si potrà recuperare.', confirm: 'Elimina', danger: true })
    if (!ok) return
    try {
      await waitJob(await api.purge(list.map((i) => i.id)))
      load()
    } catch (err) {
      toastError(err)
    }
  }

  async function emptyAll() {
    const ok = await confirm({ title: 'Svuotare il cestino?', message: `${items.length === 1 ? 'L\'elemento' : `I ${number(items.length)} elementi`} verranno eliminati per sempre.`, confirm: 'Svuota', danger: true })
    if (!ok) return
    try {
      const t = toast('Svuoto il cestino…', { timeout: 0 })
      await waitJob(await api.purge('all'))
      t.close()
      toast('Cestino svuotato')
      load()
    } catch (err) {
      toastError(err)
    }
  }

  offs.push(on('refresh', load))
  load()
  return { destroy: () => { offs.forEach((o) => o()); vl.destroy() } }
}

// ---------- Search results ----------
export function mountSearch(pane, { path, q }, ctx) {
  const info = h('p.trash-info', { role: 'status' }, `Cerco «${q}» in ${tildify(path, state.me.home)}…`)
  const scroller = h('div.list-scroll', { role: 'listbox', tabIndex: 0, 'aria-label': `Risultati per ${q}` })
  const after = h('div')
  scroller.append(after)
  pane.replaceChildren(header({ kind: 'page', title: `«${q}»`, path, back: backTo(path), onCrumb: (p) => go({ page: 'search', path: p, q }) }), info, scroller)
  let results = []
  const vl = new VList(scroller, {
    render: (e) => renderRow(e, { filter: q.replace(/[*?]/g, ''), showPath: true }),
    onClick: (i) => open(results[i]),
    onLong: (i) => A.itemMenu(results[i], { open, openAs: (e, as) => ctx.openEntry(e, as) }),
  })
  const abort = new AbortController()
  function open(e) {
    if (e.type === 'dir') go({ page: 'folder', path: e.path, file: null })
    else ctx.openEntry(e)
  }
  api.search(path, q, state.settings.showHidden, abort.signal).then((r) => {
    results = r.results
    vl.setItems(results)
    info.textContent = results.length
      ? `${number(results.length)} ${results.length === 1 ? 'risultato' : 'risultati'} in ${tildify(path, state.me.home)}${r.truncated ? ' (ricerca interrotta: restringi la cartella o il nome)' : ''}. Esclusi node_modules, .git e cache${state.settings.showHidden ? '' : ' e i file nascosti'}.`
      : ''
    if (!results.length) {
      after.replaceChildren(h('div.empty', null, icon('search'), h('h2', null, `Nessun nome contiene «${q}»`),
        h('p', null, `Ho guardato ${number(r.scanned)} elementi. Usa * e ? per i caratteri jolly, per esempio *.log.${state.settings.showHidden ? '' : ' I file nascosti sono esclusi.'}`)))
    }
  }).catch((err) => {
    if (err.name !== 'AbortError') info.textContent = err.message
  })
  return { destroy: () => { abort.abort(); vl.destroy() } }
}

// ---------- Settings ----------
const SKINS = [
  { id: 'quaderno', name: 'Quaderno', rows: [['backend/', '3 elementi'], ['server.js', '10,8 kB'], ['.env', '1,6 kB']] },
  { id: 'metro', name: 'Metropolitana', rows: [['backend', '3'], ['server.js', '10,8 kB'], ['.env', '1,6 kB']] },
  { id: 'standard', name: 'Standard', rows: [['backend', '3 elementi'], ['server.js', '10,8 kB'], ['.env', '1,6 kB']] },
]

export function mountSettings(pane) {
  const offs = []
  const scroller = h('div.page-scroll')
  const last = state.settings.lastPath || state.me.home
  pane.replaceChildren(header({ kind: 'page', title: 'Impostazioni', back: backTo(last) }), scroller)

  function render() {
    const s = state.settings
    const seg = (options, value, onPick, label) => h('div.seg', { role: 'group', 'aria-label': label },
      options.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(value === v), on: { click: () => onPick(v) } }, l)))
    const sw = (id, checked, onChange) => h('input.switch', { type: 'checkbox', id, checked, on: { change: (e) => onChange(e.target.checked) } })
    const row = (id, title, hint, control) => h('div.set-row', null, h('label.t', { for: id }, h('b', null, title), hint ? h('span', null, hint) : null), control)

    scroller.replaceChildren(h('div.set', null,
      h('section.set-sec', null, h('h2', null, 'Tema'),
        h('div.skins', { role: 'radiogroup', 'aria-label': 'Tema' }, SKINS.map((k) => h('button.skin-card', {
          type: 'button', role: 'radio', 'aria-checked': String(s.skin === k.id), on: { click: () => setPrefs({ skin: k.id }) },
        },
        h('div.skin-prev', { 'data-skin': k.id, 'aria-hidden': 'true' },
          h('div.p-hd', null, k.id === 'metro' ? 'BACKEND' : 'backend'),
          k.rows.map(([n, m]) => h('div.p-row', null, h('i.p-ic'), h('b', null, n), h('span', null, m)))),
        h('span.nm', null, k.name, s.skin === k.id ? icon('check') : null))))),
      h('section.set-sec', null, h('h2', null, 'Aspetto'),
        h('div.set-row', null, h('div.t', null, h('b', null, 'Chiaro o scuro'), h('span', null, 'Automatico segue il telefono o il computer.')),
          seg([['auto', 'Automatico'], ['light', 'Chiaro'], ['dark', 'Scuro']], s.mode, (v) => setPrefs({ mode: v }), 'Chiaro o scuro'))),
      h('section.set-sec', null, h('h2', null, 'Elenco'),
        row('set-hidden', 'Mostra file nascosti', null, sw('set-hidden', s.showHidden, (v) => setPrefs({ showHidden: v }))),
        row('set-dirs', 'Cartelle in alto', null, sw('set-dirs', s.foldersFirst, (v) => setPrefs({ foldersFirst: v })))),
      h('section.set-sec', null, h('h2', null, 'Editor'),
        row('set-wrap', 'A capo automatico', 'Le righe lunghe vanno a capo invece di scorrere.', sw('set-wrap', s.editor.wrap, (v) => setPrefs({ editor: { ...s.editor, wrap: v } }))),
        h('div.set-row', null, h('div.t', null, h('b', null, 'Dimensione del testo'), h('span', null, `${s.editor.fontSize} px`)),
          seg([[12, 'S'], [13, 'M'], [15, 'L'], [17, 'XL']], s.editor.fontSize, (v) => setPrefs({ editor: { ...s.editor, fontSize: v } }), 'Dimensione del testo'))),
      h('section.set-sec', null, h('h2', null, 'Account'),
        h('div.set-row', null, h('div.t', null, h('b', null, state.me.email), h('span', null, `Agisci sul server come utente ${state.me.user}.`))),
        h('div.set-row', null, h('div.t', null, h('b', null, 'Logout SSO')),
          h('button.btn', { type: 'button', on: { click: logout } }, icon('logout'), 'Esci'))),
      h('section.set-sec', null, h('h2', null, 'Informazioni'),
        h('div.set-row', null, h('div.t', null, h('b', null, `Filebox ${state.me.version}`),
          h('span', null, `Il cestino tiene gli elementi ${state.me.trashDays} giorni. Le bozze non salvate restano solo su questo dispositivo.`))))))
  }

  async function logout() {
    await drafts.clear()
    location.href = state.me.logoutUrl
  }

  offs.push(on('settings', render))
  render()
  return { destroy: () => offs.forEach((o) => o()) }
}

// ---------- Places (mobile sheet and desktop sidebar) ----------
function placeItems() {
  const s = state.settings
  const home = state.me.home
  const bookmarks = s.bookmarks || []
  const recent = (s.recent || []).slice(0, 6)
  return { home, bookmarks, recent }
}

export function showPlaces() {
  const { home, bookmarks, recent } = placeItems()
  menu({ title: 'Luoghi', items: [
    { group: 'Preferiti' },
    ...bookmarks.map((p) => ({ icon: p === home ? 'home' : 'folder', label: tildify(p, home), action: () => go({ page: 'folder', path: p, file: null }) })),
    { icon: 'server', label: 'Radice', hint: '/', action: () => go({ page: 'folder', path: '/', file: null }) },
    recent.length && { group: 'Aperti di recente' },
    ...recent.map((p) => ({ icon: 'file', label: basename(p), hint: tildify(dirname(p), home), action: () => go({ page: 'folder', path: dirname(p), file: p }) })),
    { sep: true },
    { icon: 'pulse', label: 'Server', hint: 'CPU, RAM, processi', action: () => go({ page: 'server', tab: 'panoramica' }) },
    { icon: 'trash', label: 'Cestino', action: () => go({ page: 'trash' }) },
    { icon: 'sliders', label: 'Impostazioni', action: () => go({ page: 'settings' }) },
  ] })
}

export function renderSidebar(el) {
  const draw = () => {
    const { home, bookmarks, recent } = placeItems()
    const r = state.route || {}
    const cur = r.page === 'folder' ? r.path : null
    const item = (ic, label, sub, onClick, current) => h('li', null, h('button.side-i', { type: 'button', 'aria-current': current ? 'true' : null, on: { click: onClick } },
      icon(ic), h('span.t', null, h('span.ell', null, label), sub ? h('small', null, sub) : null)))
    el.replaceChildren(
      h('div.side-top', null, h('b', null, 'Filebox'), h('small', null, `${state.me.user} su ${location.hostname.replace(/^files\./, '')}`)),
      h('nav.side-sec', { 'aria-label': 'Preferiti' }, h('h2', null, 'Preferiti'), h('ul', { style: 'list-style:none;margin:0;padding:0' },
        bookmarks.map((p) => item(p === home ? 'home' : 'folder', basename(p) || '/', tildify(p, home), () => go({ page: 'folder', path: p, file: state.route?.file ?? null }), cur === p)),
        item('server', 'Radice', '/', () => go({ page: 'folder', path: '/', file: state.route?.file ?? null }), cur === '/'))),
      recent.length ? h('nav.side-sec', { 'aria-label': 'Recenti' }, h('h2', null, 'Aperti di recente'), h('ul', { style: 'list-style:none;margin:0;padding:0' },
        recent.map((p) => item('file', basename(p), tildify(dirname(p), home), () => go({ page: 'folder', path: dirname(p), file: p }), r.file === p)))) : null,
      h('div.side-foot', null,
        h('ul', { style: 'list-style:none;margin:0;padding:0' },
          item('pulse', 'Server', null, () => go({ page: 'server', tab: 'panoramica' }), r.page === 'server'),
          item('trash', 'Cestino', null, () => go({ page: 'trash' }), r.page === 'trash'),
          item('sliders', 'Impostazioni', null, () => go({ page: 'settings' }), r.page === 'settings')),
        h('p.side-me', null, state.me.email)))
  }
  on('settings', draw)
  on('route', () => requestAnimationFrame(draw))
  draw()
}

