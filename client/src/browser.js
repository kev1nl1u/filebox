import { h, icon, debounce, isDesktop } from './dom.js'
import { api } from './api.js'
import { state, on, emit } from './state.js'
import { header, iconButton, lineOf } from './header.js'
import { VList, renderRow, skeletonRows } from './vlist.js'
import { go } from './router.js'
import { basename, dirname, inside } from './format.js'
import { menu } from './sheets.js'
import { toast, toastError } from './toast.js'
import * as A from './actions.js'
import { uploadFiles, pickFiles, filesFromDrop, showUploads, summary } from './uploads.js'
import { setPrefs, toggleBookmark } from './prefs.js'
import { showPlaces } from './pages.js'

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' })
const SORT_LABEL = { name: 'Nome', mtime: 'Modificati', size: 'Dimensione', type: 'Tipo' }
const scrollMemory = new Map()
const extOf = (n) => (n.lastIndexOf('.') > 0 ? n.slice(n.lastIndexOf('.') + 1).toLowerCase() : '')
const isDirLike = (e) => e.type === 'dir'

function sortEntries(list, { key, dir }, foldersFirst) {
  const sign = dir === 'desc' ? -1 : 1
  const by = {
    name: (a, b) => collator.compare(a.name, b.name),
    mtime: (a, b) => a.mtime - b.mtime,
    size: (a, b) => (a.size ?? a.count ?? -1) - (b.size ?? b.count ?? -1),
    type: (a, b) => collator.compare(extOf(a.name), extOf(b.name)) || collator.compare(a.name, b.name),
  }[key]
  return list.sort((a, b) => {
    if (foldersFirst && isDirLike(a) !== isDirLike(b)) return isDirLike(a) ? -1 : 1
    return sign * by(a, b) || collator.compare(a.name, b.name)
  })
}

export function mountFolder(pane, path, ctx) {
  const v = { entries: [], items: [], dir: null, error: null, loaded: false, focus: -1, anchor: -1, loadedAt: 0 }
  let filter = ''
  let abort = null
  const offs = []

  const hdrHost = h('div', { style: 'display:contents' })
  const tb = h('div.tb')
  const scroller = h('div.list-scroll', {
    role: 'listbox', tabIndex: 0, 'aria-label': `Contenuto di ${path}`, 'aria-multiselectable': 'true',
    dataset: { line: lineOf(path) },
  })
  const after = h('div')
  scroller.append(after)
  const clipHost = h('div', { style: 'display:contents' })
  const ab = h('nav.ab', { 'aria-label': 'Azioni' })
  const drop = h('div.drop', { hidden: true }, h('p', null, `Rilascia per caricare in ${basename(path) || '/'}`))
  pane.replaceChildren(hdrHost, tb, scroller, clipHost, ab, drop)

  const maxSize = () => v.items.reduce((m, e) => (e.type === 'file' && e.size > m ? e.size : m), 0)
  let maxCache = 0
  const vl = new VList(scroller, {
    render: (e, i) => {
      const row = renderRow(e, { filter, maxSize: maxCache })
      if (i === v.focus) row.classList.add('focus')
      return row
    },
    onClick: (i, e) => click(i, e),
    onLong: (i) => longPress(i),
  })

  // ---------- data ----------
  async function load({ keepScroll = false, from } = {}) {
    abort?.abort()
    abort = new AbortController()
    const signal = abort.signal
    const slow = setTimeout(() => {
      if (!v.loaded) {
        vl.setItems([])
        vl.inner.replaceChildren(...skeletonRows())
      }
    }, 150)
    try {
      const res = await api.list(path, signal)
      if (signal.aborted) return
      v.dir = res.dir
      v.entries = res.entries
      v.error = null
      state.folder = res
    } catch (err) {
      if (err.name === 'AbortError') return
      v.error = err
      v.entries = []
      state.folder = null
    } finally {
      clearTimeout(slow)
    }
    v.loaded = true
    v.loadedAt = Date.now()
    const top = scroller.scrollTop
    compute()
    renderHeader()
    renderToolbar()
    renderActions()
    if (keepScroll) {
      scroller.scrollTop = top
      vl.paint()
    } else if (from && inside(from, path)) {
      const child = from.slice(path === '/' ? 1 : path.length + 1).split('/')[0]
      const i = v.items.findIndex((e) => e.name === child)
      if (i >= 0) {
        setFocus(i)
        vl.scrollToIndex(i, true)
      }
    } else if (scrollMemory.has(path)) {
      scroller.scrollTop = scrollMemory.get(path)
      vl.paint()
    }
  }

  function compute() {
    const s = state.settings
    let list = v.entries
    if (!s.showHidden) list = list.filter((e) => !e.name.startsWith('.'))
    if (filter) {
      const q = filter.toLowerCase()
      list = list.filter((e) => e.name.toLowerCase().includes(q))
    }
    v.items = sortEntries([...list], s.sort, s.foldersFirst)
    maxCache = maxSize()
    if (v.focus >= v.items.length) v.focus = v.items.length - 1
    vl.inner.replaceChildren()
    vl.setItems(v.items, { keepScroll: true })
    renderAfter()
  }

  // ---------- header, toolbar, after-list, actions ----------
  function renderHeader() {
    const parent = path === '/' ? null : dirname(path)
    hdrHost.replaceChildren(header({
      kind: 'folder', title: path === '/' ? '/' : basename(path), path,
      back: parent ? { label: basename(parent) || '/', aria: `Cartella superiore: ${parent}`, onClick: () => goFolder(parent) } : null,
      actions: [iconButton('more', 'Azioni sulla cartella', folderMenu)],
      onCrumb: (p) => p !== path && goFolder(p),
    }))
    if (ctx.arrive) {
      hdrHost.querySelector('.crumbs')?.classList.add('arrive')
      ctx.arrive = false
    }
  }

  function renderToolbar() {
    if (state.selecting) {
      const n = state.selected.size
      tb.replaceChildren(h('div.tb-sel', { role: 'status' },
        h('span.ell', null, n === 1 ? '1 selezionato' : `${n} selezionati`),
        h('span', { style: 'flex:1' }),
        h('button.btn.ghost', { type: 'button', on: { click: selectAll } }, n === v.items.length && n ? 'Nessuno' : 'Tutti'),
        h('button.btn', { type: 'button', on: { click: exitSelection } }, 'Fine')))
      return
    }
    const input = h('input', {
      type: 'search', value: filter, placeholder: `Filtra in ${basename(path) || '/'}`, 'aria-label': 'Filtra questa cartella',
      autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
      on: {
        input: debounce(() => {
          filter = input.value.trim()
          clear.hidden = !input.value
          compute()
          scroller.scrollTop = 0
        }, 80),
        keydown: (e) => {
          if (e.key === 'Enter' && input.value.trim()) searchDeep(input.value.trim())
          if (e.key === 'Escape') {
            input.value = ''
            filter = ''
            clear.hidden = true
            compute()
            scroller.focus()
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setFocus(0)
            scroller.focus()
          }
        },
      },
    })
    const clear = h('button.tb-clear', {
      type: 'button', 'aria-label': 'Cancella filtro', hidden: !filter,
      on: { click: () => { input.value = ''; filter = ''; clear.hidden = true; compute(); input.focus() } },
    }, icon('close'))
    const s = state.settings.sort
    tb.replaceChildren(
      h('label.tb-filter', null, icon('search'), input, clear),
      h('button.tb-sort', { type: 'button', 'aria-label': `Ordina: ${SORT_LABEL[s.key]}`, on: { click: sortMenu } },
        SORT_LABEL[s.key], icon('sort')))
    tb.querySelector('.tb-sort .i').style.transform = s.dir === 'asc' ? 'scaleY(-1)' : ''
    focusFilter = () => input.focus()
  }
  let focusFilter = () => {}

  function renderAfter() {
    after.replaceChildren()
    if (v.error) {
      const denied = v.error.code === 'permission'
      after.append(h('div.empty', null, icon(denied ? 'lock' : 'alert'),
        h('h2', null, denied ? 'Non puoi aprire questa cartella' : v.error.code === 'not_found' ? 'Questa cartella non esiste' : 'Non riesco a leggere la cartella'),
        h('p', null, v.error.message),
        h('div.acts', null,
          path !== '/' ? h('button.btn', { type: 'button', on: { click: () => goFolder(dirname(path)) } }, 'Cartella superiore') : null,
          h('button.btn', { type: 'button', on: { click: () => goFolder(state.me.home) } }, 'Vai alla home'),
          v.error.code !== 'permission' && v.error.code !== 'not_found' ? h('button.btn', { type: 'button', on: { click: () => load() } }, 'Riprova') : null)))
      return
    }
    if (!v.loaded) return
    const hidden = v.entries.filter((e) => e.name.startsWith('.')).length
    if (!v.items.length && filter) {
      after.append(h('div.empty', null, icon('search'),
        h('h2', null, `Niente che contenga «${filter}» qui`),
        h('p', null, 'Il filtro guarda solo questa cartella.'),
        h('div.acts', null, h('button.btn.primary', { type: 'button', on: { click: () => searchDeep(filter) } }, 'Cerca nelle sottocartelle'))))
      return
    }
    if (!v.items.length) {
      const writable = v.dir?.writable
      after.append(h('div.empty', null, icon('folder'),
        h('h2', null, hidden ? `Ci sono solo file nascosti (${hidden})` : 'Cartella vuota'),
        h('p', null, hidden ? 'I file che iniziano con il punto sono nascosti dalle impostazioni.' : writable ? 'Carica un file qui o crea una cartella.' : 'È vuota, e l\'utente ubuntu non può scriverci.'),
        h('div.acts', null,
          hidden ? h('button.btn', { type: 'button', on: { click: () => setPrefs({ showHidden: true }) } }, 'Mostra nascosti') : null,
          writable ? h('button.btn.primary', { type: 'button', on: { click: upload } }, 'Carica file') : null,
          writable ? h('button.btn', { type: 'button', on: { click: () => A.newFolder(path) } }, 'Nuova cartella') : null)))
      return
    }
    if (filter) {
      after.append(h('button.list-more', { type: 'button', on: { click: () => searchDeep(filter) } }, icon('search'), `Cerca «${filter}» in tutte le sottocartelle`))
    } else if (!state.settings.showHidden && hidden) {
      after.append(h('p.list-note', null, `${hidden} ${hidden === 1 ? 'elemento nascosto' : 'elementi nascosti'}. `,
        h('button.btn.ghost', { type: 'button', style: 'min-height:32px;padding:0 6px', on: { click: () => setPrefs({ showHidden: true }) } }, 'Mostra')))
    }
  }

  function renderActions() {
    const up = summary()
    const btn = (ic, label, onClick, extra = {}) =>
      h(`button.ab-btn${extra.danger ? '.danger' : ''}`, { type: 'button', disabled: extra.disabled, on: { click: onClick } }, icon(ic), h('span.lbl', null, label))
    if (state.selecting) {
      const picked = selectedEntries()
      const none = !picked.length
      ab.replaceChildren(
        btn('move', 'Sposta', () => A.startClipboard('move', picked), { disabled: none }),
        btn('copy', 'Copia', () => A.startClipboard('copy', picked), { disabled: none }),
        btn('download', 'Scarica', () => A.downloadEntries(path, picked), { disabled: none }),
        btn('trash', 'Cestino', async () => {
          const res = await A.trashItems(picked)
          if (res?.done.length) exitSelection()
        }, { disabled: none, danger: true }),
        btn('more', 'Altro', () => menu({ title: picked.length === 1 ? picked[0].name : `${picked.length} elementi`, items: [
          { icon: 'download', label: 'Scarica come .tar.gz', action: () => A.downloadEntries(path, picked, 'tgz') },
          { icon: 'copy', label: 'Copia percorsi', action: () => A.copyPath(picked.map((e) => e.path).join('\n')) },
          { sep: true },
          { icon: 'close', label: 'Elimina definitivamente', danger: true, action: async () => {
            await A.deleteItems(picked)
            exitSelection()
          } },
        ] }), { disabled: none }))
    } else {
      const writable = Boolean(v.dir?.writable)
      ab.replaceChildren(
        btn('places', 'Luoghi', () => showPlaces()),
        btn('upload', 'Carica', upload, { disabled: !writable }),
        btn('plus', 'Nuovo', newMenu, { disabled: !writable }),
        btn('select', 'Seleziona', () => enterSelection(), { disabled: !v.items.length }))
      if (up.live || up.failed) {
        const b = btn('upload', up.live ? `${up.pct}%` : 'Errori', showUploads, { danger: !up.live })
        b.append(h('span.ab-progress', { style: `width:${up.pct}%` }))
        b.setAttribute('aria-label', up.live ? `Caricamenti in corso, ${up.pct}%` : 'Caricamenti non riusciti')
        ab.append(b)
      }
    }
    renderClip()
  }

  function renderClip() {
    clipHost.replaceChildren()
    const c = state.clipboard
    if (!c) return
    const n = c.items.length
    const what = n === 1 ? `«${c.items[0].name}»` : `${n} elementi`
    const writable = Boolean(v.dir?.writable)
    clipHost.append(h('div.clip-bar', { role: 'region', 'aria-label': 'Spostamento in corso' },
      h('p', null, writable
        ? `${c.op === 'move' ? 'Sposta' : 'Copia'} ${what} in ${basename(path) || '/'}?`
        : `Qui non puoi scrivere: apri un'altra cartella per ${c.op === 'move' ? 'spostare' : 'copiare'} ${what}.`),
      h('button.btn', { type: 'button', on: { click: A.cancelClipboard } }, 'Annulla'),
      h('button.btn.primary', { type: 'button', disabled: !writable, on: { click: () => A.pasteClipboard(path) } }, c.op === 'move' ? 'Sposta qui' : 'Copia qui')))
  }

  // ---------- interactions ----------
  function goFolder(p) {
    go({ page: 'folder', path: p, file: isDesktop() ? state.route?.file ?? null : null })
  }

  function openEntry(e) {
    if (e.type === 'dir') {
      if (!e.enterable) return toast(`Non puoi aprire ${e.name}: permesso negato.`, { kind: 'error' })
      return goFolder(e.path)
    }
    ctx.openEntry(e)
  }

  function click(i, ev) {
    const e = v.items[i]
    if (!e) return
    setFocus(i)
    if (ev.shiftKey && state.selecting && v.anchor >= 0) {
      const [a, b] = [Math.min(v.anchor, i), Math.max(v.anchor, i)]
      for (let k = a; k <= b; k++) state.selected.add(v.items[k].path)
      return selectionChanged()
    }
    if ((ev.metaKey || ev.ctrlKey) && !state.selecting) enterSelection()
    if (state.selecting) {
      toggle(e)
      v.anchor = i
      return
    }
    openEntry(e)
  }

  function longPress(i) {
    const e = v.items[i]
    if (!e) return
    setFocus(i)
    if (state.selecting) {
      toggle(e)
      return
    }
    A.itemMenu(e, { open: openEntry, openAs: (x, as) => ctx.openEntry(x, as) })
  }

  function setFocus(i) {
    const prev = vl.rows.get(v.focus)
    prev?.classList.remove('focus')
    v.focus = i
    const row = vl.rows.get(i)
    row?.classList.add('focus')
    if (row) scroller.setAttribute('aria-activedescendant', row.id)
  }

  function toggle(e) {
    if (state.selected.has(e.path)) state.selected.delete(e.path)
    else state.selected.add(e.path)
    selectionChanged()
  }

  function selectionChanged() {
    vl.repaint()
    renderToolbar()
    renderActions()
  }

  function enterSelection(e) {
    state.selecting = true
    document.querySelector('.app')?.classList.add('selecting')
    if (e) state.selected.add(e.path)
    selectionChanged()
  }

  function exitSelection() {
    state.selecting = false
    state.selected.clear()
    document.querySelector('.app')?.classList.remove('selecting')
    selectionChanged()
  }

  function selectAll() {
    if (state.selected.size === v.items.length) state.selected.clear()
    else v.items.forEach((e) => state.selected.add(e.path))
    selectionChanged()
  }

  const selectedEntries = () => v.items.filter((e) => state.selected.has(e.path))

  function searchDeep(q) {
    go({ page: 'search', path, q })
  }

  async function upload() {
    const files = await pickFiles()
    if (files.length) uploadFiles(files, path)
  }

  function newMenu() {
    menu({ title: `Nuovo in ${basename(path) || '/'}`, items: [
      { icon: 'newdir', label: 'Cartella', action: () => A.newFolder(path) },
      { icon: 'newfile', label: 'File di testo', action: async () => {
        const p = await A.newFile(path)
        if (p) ctx.openEntry({ path: p, name: basename(p), type: 'file' })
      } },
      { sep: true },
      { icon: 'upload', label: 'Carica file', action: upload },
      !/iPhone|iPad/.test(navigator.userAgent) && { icon: 'upload', label: 'Carica una cartella intera', action: async () => {
        const files = await pickFiles({ directory: true })
        if (files.length) uploadFiles(files, path)
      } },
    ] })
  }

  function sortMenu() {
    const s = state.settings
    const pick = (key) => {
      const dir = s.sort.key === key ? (s.sort.dir === 'asc' ? 'desc' : 'asc') : key === 'mtime' || key === 'size' ? 'desc' : 'asc'
      setPrefs({ sort: { key, dir } })
    }
    const arrow = (key) => (s.sort.key === key ? (s.sort.dir === 'asc' ? 'crescente' : 'decrescente') : null)
    menu({ title: 'Ordina e mostra', items: [
      ...Object.entries(SORT_LABEL).map(([key, label]) => ({ icon: s.sort.key === key ? 'check' : 'sort', label, hint: arrow(key), on: s.sort.key === key, action: () => pick(key) })),
      { sep: true },
      { icon: s.foldersFirst ? 'check' : 'folder', label: 'Cartelle in alto', on: s.foldersFirst, action: () => setPrefs({ foldersFirst: !s.foldersFirst }) },
      { icon: s.showHidden ? 'check' : 'eye', label: 'Mostra file nascosti', on: s.showHidden, action: () => setPrefs({ showHidden: !s.showHidden }) },
    ] })
  }

  function folderMenu() {
    const marked = (state.settings.bookmarks || []).includes(path)
    const entry = { name: basename(path) || '/', path, type: 'dir', enterable: true, writable: v.dir?.writable, readable: true,
      mtime: v.dir?.mtime, owner: v.dir?.owner, group: v.dir?.group, perms: v.dir?.perms, mode: '', count: v.entries.length }
    menu({ title: basename(path) || '/', subtitle: path, mono: true, items: [
      v.dir?.writable && { icon: 'newdir', label: 'Nuova cartella', action: () => A.newFolder(path) },
      v.dir?.writable && { icon: 'newfile', label: 'Nuovo file', action: async () => {
        const p = await A.newFile(path)
        if (p) ctx.openEntry({ path: p, name: basename(p), type: 'file' })
      } },
      v.dir?.writable && { icon: 'upload', label: 'Carica file', action: upload },
      { sep: true },
      { icon: marked ? 'starred' : 'star', label: marked ? 'Togli dai preferiti' : 'Aggiungi ai preferiti', action: () => {
        toast(toggleBookmark(path) ? 'Aggiunta ai preferiti' : 'Tolta dai preferiti')
      } },
      { icon: 'search', label: 'Cerca nelle sottocartelle', action: async () => {
        focusFilter()
        toast('Scrivi cosa cercare e premi Invio.')
      } },
      { icon: 'refresh', label: 'Aggiorna', action: () => load({ keepScroll: true }) },
      { sep: true },
      path !== '/' && { icon: 'download', label: 'Scarica come .zip', action: () => A.downloadEntries(dirname(path), [entry]) },
      path !== '/' && { icon: 'download', label: 'Scarica come .tar.gz', action: () => A.downloadEntries(dirname(path), [entry], 'tgz') },
      { icon: 'copy', label: 'Copia percorso', action: () => A.copyPath(path) },
      { icon: 'info', label: 'Dettagli e spazio occupato', action: () => A.showDetails(entry) },
    ] })
  }

  // ---------- keyboard ----------
  scroller.addEventListener('keydown', (e) => {
    if (e.target !== scroller) return
    const n = v.items.length
    const cur = v.items[v.focus]
    const key = e.key
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      e.preventDefault()
      const next = Math.max(0, Math.min(n - 1, v.focus + (key === 'ArrowDown' ? 1 : -1)))
      setFocus(next)
      vl.scrollToIndex(next)
      setFocus(next)
    } else if (key === 'Home' || key === 'End') {
      e.preventDefault()
      const next = key === 'Home' ? 0 : n - 1
      vl.scrollToIndex(next)
      setFocus(next)
    } else if (key === 'Enter' && cur) {
      e.preventDefault()
      if (state.selecting) toggle(cur)
      else openEntry(cur)
    } else if (key === ' ' && cur) {
      e.preventDefault()
      if (!state.selecting) enterSelection()
      toggle(cur)
    } else if ((key === 'Backspace' || (key === 'ArrowUp' && e.altKey)) && path !== '/') {
      e.preventDefault()
      goFolder(dirname(path))
    } else if (key === 'Delete' && (cur || state.selected.size)) {
      e.preventDefault()
      A.trashItems(state.selecting && state.selected.size ? selectedEntries() : [cur]).then((r) => r?.done.length && state.selecting && exitSelection())
    } else if (key === 'F2' && cur) {
      e.preventDefault()
      A.renameItem(cur)
    } else if (key === 'Escape' && state.selecting) {
      exitSelection()
    } else if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'a') {
      e.preventDefault()
      if (!state.selecting) enterSelection()
      v.items.forEach((x) => state.selected.add(x.path))
      selectionChanged()
    } else if (key === '/') {
      e.preventDefault()
      focusFilter()
    }
  })
  scroller.addEventListener('focus', () => {
    if (v.focus < 0 && v.items.length) setFocus(0)
  })

  // ---------- drag and drop upload ----------
  let depth = 0
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files')
  pane.addEventListener('dragenter', (e) => {
    if (!hasFiles(e) || !v.dir?.writable) return
    e.preventDefault()
    depth++
    drop.hidden = false
  })
  pane.addEventListener('dragover', (e) => {
    if (hasFiles(e) && v.dir?.writable) e.preventDefault()
  })
  pane.addEventListener('dragleave', () => {
    if (--depth <= 0) {
      depth = 0
      drop.hidden = true
    }
  })
  pane.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    depth = 0
    drop.hidden = true
    try {
      const files = await filesFromDrop(e.dataTransfer)
      if (files.length) uploadFiles(files, path)
    } catch (err) {
      toastError(err)
    }
  })

  // ---------- subscriptions ----------
  offs.push(on('refresh', () => load({ keepScroll: true })))
  offs.push(on('drafts', () => vl.repaint()))
  offs.push(on('clipboard', renderActions))
  offs.push(on('uploads', renderActions))
  offs.push(on('selection', () => {
    document.querySelector('.app')?.classList.toggle('selecting', state.selecting)
    selectionChanged()
  }))
  offs.push(on('settings', (patch) => {
    if ('sort' in patch || 'showHidden' in patch || 'foldersFirst' in patch) {
      compute()
      renderToolbar()
    }
    if ('skin' in patch) {
      vl.measure()
      vl.setItems(v.items, { keepScroll: true })
    }
  }))
  const onVisible = () => {
    if (document.visibilityState === 'visible' && Date.now() - v.loadedAt > 3000) load({ keepScroll: true })
  }
  document.addEventListener('visibilitychange', onVisible)

  state.selecting = false
  state.selected.clear()
  document.querySelector('.app')?.classList.remove('selecting')
  renderHeader()
  renderToolbar()
  renderActions()
  load({ from: ctx.from })

  return {
    path,
    reload: (opts) => load(opts),
    focusList: () => scroller.focus(),
    destroy() {
      scrollMemory.set(path, scroller.scrollTop)
      abort?.abort()
      offs.forEach((off) => off())
      document.removeEventListener('visibilitychange', onVisible)
      vl.destroy()
    },
  }
}
