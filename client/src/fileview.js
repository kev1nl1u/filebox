import { h, icon, isDesktop } from './dom.js'
import { api, rawUrl, waitJob } from './api.js'
import { state, emit, on } from './state.js'
import { header, iconButton } from './header.js'
import { basename, dirname, join, size, date, dateLong, tildify } from './format.js'
import { langOf, extOf, LANG_LABEL } from './filetypes.js'
import { drafts } from './drafts.js'
import { toast, toastError } from './toast.js'
import { confirm } from './sheets.js'
import * as A from './actions.js'
import { createEditor } from './editor.js'
import { merge3 } from './merge3.js'
import { mountTail } from './tail.js'
import { rememberRecent, setPrefs } from './prefs.js'
import { go } from './router.js'

// Text files that can also be shown rendered; each renderer loads on demand.
function previewer(path) {
  if (langOf(path) === 'markdown') return () => import('./markdown.js').then((m) => m.renderMarkdown)
  if (['html', 'htm', 'xhtml'].includes(extOf(basename(path)))) return () => import('./htmlview.js').then((m) => m.renderHtml)
  return null
}

export function mountFile(pane, path, { as, onClose }) {
  let entry = null
  let editor = null
  let tail = null
  let text = null // { encoding, bom, eol, etag }
  let saving = false
  let merging = false
  let destroyed = false
  let renderPreview = null // markdown.js or htmlview.js, for files that have a rendered view
  let preview = false
  let wantPreview = true
  const offs = []

  const hdrHost = h('div', { style: 'display:contents' })
  const bannerHost = h('div', { style: 'display:contents' })
  const status = h('div.fv-status', { role: 'status' })
  const body = h('div.fv-body')
  const tools = h('nav.ab.fv-tools', { 'aria-label': 'Strumenti' })
  pane.replaceChildren(hdrHost, bannerHost, status, body, tools)
  body.replaceChildren(h('div.fv-loading', { 'aria-hidden': 'true' }, ...[62, 48, 71, 35, 54, 66, 40].map((w) => h('i', { style: `width:${w}%` }))))
  status.hidden = true
  tools.hidden = true

  const saveBtn = h('button.hdr-save', { type: 'button', hidden: true, disabled: true, on: { click: () => save() } }, 'Salva', h('span.cnt', { hidden: true }))

  function renderHeader() {
    const dir = dirname(path)
    hdrHost.replaceChildren(header({
      kind: 'file', title: basename(path), path: dir, currentLast: false,
      back: { label: basename(dir) || '/', aria: `Chiudi e torna a ${dir}`, onClick: close },
      actions: [saveBtn, iconButton('more', 'Azioni sul file', fileMenu)],
      onCrumb: (p) => go({ page: 'folder', path: p, file: isDesktop() ? path : null }),
    }))
  }

  function close() {
    onClose?.()
  }

  function banner({ kind = '', ic = 'info', title, text: msg, actions = [] }) {
    bannerHost.replaceChildren(h(`div.banner${kind ? '.' + kind : ''}`, { role: kind === 'danger' ? 'alert' : 'status' },
      icon(ic), h('div.txt', null, h('b', null, title), msg ? h('span', null, msg) : null),
      actions.length ? h('div.acts', null, actions) : null))
  }
  const clearBanner = () => bannerHost.replaceChildren()
  const btn = (label, onClick, cls = '') => h(`button.btn${cls}`, { type: 'button', on: { click: onClick } }, label)

  // ---------- loading ----------
  async function load(mode = as) {
    as = mode
    teardownView()
    try {
      const res = await api.open(path, mode)
      if (destroyed) return
      entry = res.entry
      if (res.view === 'dir') {
        go({ page: 'folder', path, file: null }, { replace: true })
        return
      }
      rememberRecent(path)
      renderHeader()
      switch (res.view) {
        case 'text': return showText(res.text)
        case 'tail': return showTail(res.tooBig)
        case 'image': case 'video': case 'audio': case 'pdf': return showMedia(res.view)
        case 'denied': return showDenied()
        default: return showBinary(res.description)
      }
    } catch (err) {
      if (destroyed) return
      renderHeader()
      body.replaceChildren(h('div.facts-panel', null,
        h('h2', null, err.code === 'not_found' ? 'Questo file non esiste più' : 'Non riesco ad aprire il file'),
        h('p', null, err.message),
        h('div.acts', null, btn('Torna alla cartella', close), err.code !== 'not_found' ? btn('Riprova', () => load()) : null)))
    }
  }

  function teardownView() {
    editor?.destroy()
    tail?.destroy()
    editor = null
    tail = null
    merging = false
    preview = false
    body.classList.remove('preview-on')
    clearBanner()
    saveBtn.hidden = true
    status.hidden = true
    tools.hidden = true
    state.fileDirty = false
  }

  // ---------- text editor ----------
  async function showText(t) {
    text = { encoding: t.encoding, bom: t.bom, eol: t.eol, etag: t.etag }
    const serverText = t.content.replace(/\r\n/g, '\n')
    const readOnly = !entry.writable
    const draft = await drafts.get(path)
    let merged = null
    if (destroyed) return
    body.replaceChildren()
    body.style.setProperty('--code-size', `${state.settings.editor.fontSize}px`)
    editor = await createEditor(body, {
      path, lang: langOf(path), text: serverText, readOnly, wrap: state.settings.editor.wrap,
      onChange: () => {
        scheduleDraft()
        updateSave()
      },
      onCount: (n) => {
        changes = n
        updateSave()
        renderStatus()
      },
      onSave: () => save(),
    })
    const loadPreview = previewer(path)
    renderPreview = loadPreview ? await loadPreview() : null
    if (destroyed) return
    saveBtn.hidden = readOnly
    status.hidden = false
    const restored = !readOnly && draft && draft.content !== serverText
    if (renderPreview && wantPreview && !restored) setPreview(true, { remember: false })
    renderTools()
    renderStatus()
    if (readOnly) {
      const mine = entry.owner === state.me.user
      banner({
        kind: 'warn', ic: 'lock', title: 'Sola lettura',
        text: mine ? `I permessi (${entry.perms}) non permettono di scriverlo.` : `Appartiene a ${entry.owner} (${entry.perms}): l'utente ubuntu può solo leggerlo.`,
        actions: [btn('Copia nella home per modificarlo', copyToHome)],
      })
    } else if (draft && draft.content !== serverText) {
      if (draft.etag === text.etag) {
        editor.replaceAll(draft.content)
        banner({
          ic: 'restore', title: 'Modifiche non salvate ripristinate',
          text: `Erano rimaste in sospeso dal ${dateLong(draft.savedAt)}.`,
          actions: [btn('Scarta', discardDraft), btn('Salva', () => save(), '.primary')],
        })
      } else if (typeof draft.base === 'string' && (merged = merge3(draft.base, serverText, draft.content))) {
        editor.replaceAll(merged.text)
        banner({
          ic: 'merge', title: 'Modifiche non salvate ripristinate e unite',
          text: `Le avevi scritte il ${dateLong(draft.savedAt)}; nel frattempo il file è cambiato sul server e ho unito le due versioni. Controlla e salva.`,
          actions: [btn('Scarta le mie', discardDraft), btn('Confronta', () => {
            setPreview(false)
            editor.startMerge(serverText)
          }), btn('Salva', () => save(), '.primary')],
        })
      } else {
        banner({
          kind: 'danger', ic: 'alert', title: 'Modifiche non salvate su una versione vecchia',
          text: `Le hai scritte il ${dateLong(draft.savedAt)}, ma poi il file è cambiato sul server.`,
          actions: [btn('Scarta le mie', discardDraft), btn('Confronta', () => compareWith(serverText, draft.content), '.primary')],
        })
      }
    } else if (draft) {
      await drafts.del(path)
      state.drafts.delete(path)
      emit('drafts')
    }
    if (isDesktop() && !readOnly && !preview) editor.focus()
  }

  // Markdown and HTML: the rendered page sits over the editor, which stays
  // mounted so edits, drafts and saving work the same in both modes.
  let previewRun = 0
  async function setPreview(on, { remember = true } = {}) {
    if (!editor || !renderPreview) return
    if (remember) wantPreview = on
    if (on === preview) return
    preview = on
    const run = ++previewRun
    body.querySelector(':scope > .fv-preview')?.remove()
    body.classList.toggle('preview-on', on)
    renderTools()
    renderStatus()
    if (!on) {
      if (isDesktop() && entry.writable) editor.focus()
      return
    }
    const view = await renderPreview(editor.getText(), path)
    if (run !== previewRun || !preview || destroyed) return
    view.classList.add('fv-preview')
    body.append(view)
  }

  let changes = 0
  let draftTimer = 0
  function scheduleDraft() {
    clearTimeout(draftTimer)
    draftTimer = setTimeout(async () => {
      if (!editor) return
      if (editor.isDirty()) {
        await drafts.put({ path, content: editor.getText(), base: editor.getBaseText(), etag: text.etag, savedAt: Date.now() })
        if (!state.drafts.has(path)) {
          state.drafts.add(path)
          emit('drafts')
        }
      } else if (state.drafts.has(path)) {
        await drafts.del(path)
        state.drafts.delete(path)
        emit('drafts')
      }
    }, 600)
  }

  function updateSave() {
    const dirty = editor?.isDirty() ?? false
    state.fileDirty = dirty
    saveBtn.disabled = !dirty || saving
    const cnt = saveBtn.querySelector('.cnt')
    cnt.hidden = !dirty || !changes
    cnt.textContent = changes
  }

  let savedAt = 0
  function renderStatus() {
    if (!editor) return
    const facts = [LANG_LABEL[langOf(path)] || 'Testo', text.encoding === 'latin1' ? 'Latin-1' : 'UTF-8', text.eol === 'crlf' ? 'CRLF' : 'LF']
    if (text.bom) facts.push('BOM')
    const left = !entry.writable
      ? h('span', null, `Sola lettura · ${entry.owner}`)
      : changes && editor.isDirty()
        ? h('span.changes', null, icon('tick'), changes === 1 ? '1 modifica da salvare' : `${changes} modifiche da salvare`)
        : Date.now() - savedAt < 4000
          ? h('span.saved', null, `Salvato · ${date(Date.now())}`)
          : h('span', null, `${size(entry.size)} · ${date(entry.mtime)}`)
    const mode = (on, label) => h('button', { type: 'button', 'aria-pressed': String(preview === on), on: { click: () => setPreview(on) } }, label)
    status.replaceChildren(left, h('span.facts', null, facts.join(' · ')),
      ...(renderPreview ? [h('div.seg.fv-mode', { role: 'group', 'aria-label': `Mostra ${LANG_LABEL[langOf(path)] || 'il file'} come` }, mode(true, 'Visualizzazione'), mode(false, 'Testo'))] : []))
  }

  function renderTools() {
    const wrap = state.settings.editor.wrap
    const tb = (ic, label, onClick, pressed) => h('button.ab-btn', {
      type: 'button', 'aria-pressed': pressed === undefined ? null : String(pressed), on: { click: onClick },
    }, icon(ic), h('span.lbl', null, label))
    if (editor && preview) {
      tools.replaceChildren(
        tb('download', 'Scarica', () => A.downloadEntries(dirname(path), [entry])),
        tb('info', 'Dettagli', () => A.showDetails(entry)))
    } else if (editor) {
      tools.replaceChildren(
        tb('undo', 'Annulla', () => editor.undo()),
        tb('redo', 'Ripeti', () => editor.redo()),
        tb('search', 'Cerca', () => editor.search()),
        tb('goto', 'Vai a riga', () => editor.gotoLine()),
        tb('wrap', 'A capo', () => {
          const on = !state.settings.editor.wrap
          setPrefs({ editor: { ...state.settings.editor, wrap: on } }, { quiet: true })
          editor.setWrap(on)
          renderTools()
        }, wrap))
    } else if (tail) {
      tools.replaceChildren(
        tb('follow', tail.following ? 'Segue' : 'Segui', () => {
          tail.toggleFollow()
          renderTools()
        }, tail.following),
        tb('wrap', 'A capo', () => {
          const on = !state.settings.editor.wrap
          setPrefs({ editor: { ...state.settings.editor, wrap: on } }, { quiet: true })
          tail.setWrap(on)
          renderTools()
        }, wrap),
        tb('refresh', 'Ricarica', () => tail.reload()),
        tb('download', 'Scarica', () => A.downloadEntries(dirname(path), [entry])))
    }
    tools.hidden = false
  }

  async function save({ force = false } = {}) {
    if (!editor || saving || !entry.writable) return
    if (!editor.isDirty() && !force) return
    saving = true
    updateSave()
    const content = editor.getText()
    try {
      const r = await api.write({ path, content, encoding: text.encoding, bom: text.bom, eol: text.eol, baseEtag: text.etag, force })
      text.etag = r.etag
      entry = { ...entry, size: r.size, mtime: r.mtime }
      savedAt = Date.now()
      changes = 0
      editor.markSaved(content)
      if (merging) {
        editor.endMerge()
        merging = false
      }
      clearBanner()
      await drafts.del(path)
      state.drafts.delete(path)
      emit('drafts')
      emit('refresh')
      setTimeout(renderStatus, 4100)
    } catch (err) {
      if (err.code === 'conflict') showConflict(err.details)
      else if (err.code === 'gone') showGone()
      else toastError(err)
    } finally {
      saving = false
      updateSave()
      renderStatus()
    }
  }

  function showConflict(d) {
    banner({
      kind: 'danger', ic: 'alert', title: 'Il file è cambiato sul server',
      text: `Qualcuno o qualcosa l'ha modificato dopo che l'hai aperto (${date(d.mtime)}, ${size(d.size)}).`,
      actions: [
        btn('Ricarica dal server', reloadFromServer),
        btn('Sovrascrivi', () => save({ force: true })),
        btn('Unisci', mergeWithServer, '.primary'),
      ],
    })
  }

  async function mergeWithServer() {
    try {
      const res = await api.open(path, 'edit')
      const theirs = res.text.content.replace(/\r\n/g, '\n')
      const mine = editor.getText()
      const merged = merge3(editor.getBaseText(), theirs, mine)
      if (!merged) {
        compareWith(theirs, mine, res.text.etag, true)
        return
      }
      text.etag = res.text.etag
      editor.setBase(theirs)
      editor.replaceAll(merged.text)
      banner({
        ic: 'merge', title: 'Unito con la versione del server',
        text: `${merged.blocks === 1 ? 'Il blocco cambiato' : `I ${merged.blocks} blocchi cambiati`} sul server ${merged.blocks === 1 ? 'è stato aggiunto' : 'sono stati aggiunti'} alle tue modifiche. Controlla e salva.`,
        actions: [btn('Confronta', () => compareWith(theirs, editor.getText())), btn('Salva', () => save(), '.primary')],
      })
    } catch (err) {
      toastError(err)
    }
  }

  // Unified review: the server's version in red, the user's in green, chunk by chunk.
  function compareWith(serverText, mine, etag, clash = false) {
    if (etag) text.etag = etag
    setPreview(false)
    editor.setBase(serverText)
    if (editor.getText() !== mine) editor.replaceAll(mine)
    editor.startMerge(serverText)
    merging = true
    banner({
      ic: 'merge', title: clash ? 'Le stesse righe sono cambiate da entrambe le parti' : 'Confronto con la versione del server',
      text: 'In rosso il testo del server, in verde il tuo. Per ogni blocco scegli «Tieni la mia» o «Usa il server», poi salva.',
      actions: [btn('Chiudi confronto', () => {
        editor.endMerge()
        merging = false
        clearBanner()
      }), btn('Salva', () => save(), '.primary')],
    })
  }

  async function reloadFromServer() {
    const ok = await confirm({ title: 'Ricaricare dal server?', message: 'Le tue modifiche non salvate andranno perse.', confirm: 'Ricarica', danger: true })
    if (!ok) return
    await drafts.del(path)
    state.drafts.delete(path)
    emit('drafts')
    load('edit')
  }

  async function discardDraft() {
    await drafts.del(path)
    state.drafts.delete(path)
    emit('drafts')
    load('edit')
  }

  function showGone() {
    banner({
      kind: 'danger', ic: 'alert', title: 'Il file non c\'è più sul server',
      text: 'È stato spostato o eliminato mentre lo modificavi. Le tue modifiche sono ancora qui.',
      actions: [btn('Ricrealo con le mie modifiche', async () => {
        try {
          const r = await api.write({ path, content: editor.getText(), encoding: text.encoding, bom: text.bom, eol: text.eol, create: true })
          text.etag = r.etag
          editor.markSaved(editor.getText())
          clearBanner()
          await drafts.del(path)
          state.drafts.delete(path)
          emit('drafts')
          emit('refresh')
        } catch (err) {
          toastError(err)
        }
      }, '.primary')],
    })
  }

  async function copyToHome() {
    try {
      const to = join(state.me.home, entry.name)
      const job = await waitJob(await api.copy([{ from: path, to, autoRename: true }]))
      if (job.errors.length) throw new Error(job.errors[0].message)
      const dest = job.result.done[0].to
      toast(`Copiato in ${tildify(dest, state.me.home)}`)
      go({ page: 'folder', path: dirname(dest), file: dest })
    } catch (err) {
      toastError(err)
    }
  }

  // ---------- other views ----------
  function showTail(tooBig) {
    status.hidden = false
    status.replaceChildren(h('span', null, tooBig ? `${size(entry.size)}: troppo grande per l'editor, letto dalla fine` : `Log · ${size(entry.size)} · ${date(entry.mtime)}`))
    tail = mountTail(body, { path, wrap: state.settings.editor.wrap, onStatus: () => {} })
    renderTools()
  }

  function showMedia(kind) {
    const url = rawUrl(path)
    status.hidden = false
    status.replaceChildren(h('span', null, `${size(entry.size)} · ${date(entry.mtime)}`), h('span.facts', null, entry.name.split('.').pop().toUpperCase()))
    let el
    if (kind === 'image') {
      const img = h('img', { src: url, alt: entry.name, decoding: 'async' })
      el = h('div.media', null, img)
      img.addEventListener('click', () => el.classList.toggle('zoom'))
      img.addEventListener('error', () => el.replaceChildren(h('p', null, 'Il browser non riesce a mostrare questa immagine.')))
    } else if (kind === 'video') {
      el = h('div.media', null, h('video', { src: url, controls: true, playsinline: true, preload: 'metadata' }))
    } else if (kind === 'audio') {
      el = h('div.media', null, h('audio', { src: url, controls: true, preload: 'metadata' }))
    } else {
      el = isDesktop()
        ? h('div.media', { style: 'padding:0' }, h('iframe', { src: url, title: entry.name }))
        : h('div.facts-panel', null, h('h2', null, 'Documento PDF'), h('p', null, `${size(entry.size)}. Si apre nel visualizzatore del telefono.`),
          h('div.acts', null, h('a.btn.primary', { href: url, target: '_blank', rel: 'noopener' }, icon('external'), 'Apri PDF'),
            btn('Scarica', () => A.downloadEntries(dirname(path), [entry]))))
    }
    body.replaceChildren(el)
    tools.replaceChildren(
      h('button.ab-btn', { type: 'button', on: { click: () => A.downloadEntries(dirname(path), [entry]) } }, icon('download'), h('span.lbl', null, 'Scarica')),
      h('button.ab-btn', { type: 'button', on: { click: () => A.showDetails(entry) } }, icon('info'), h('span.lbl', null, 'Dettagli')))
    tools.hidden = false
  }

  function showBinary(description) {
    const small = entry.size <= state.me.limits.maxEditBytes
    body.replaceChildren(h('div.facts-panel', null,
      h('h2', null, entry.special ? 'File speciale' : 'File binario'),
      h('p', null, description || (entry.special ? `È un ${entry.special}: non ha un contenuto da mostrare.` : 'Non è testo leggibile.')),
      factsList(),
      h('div.acts', null,
        entry.type === 'file' ? btn('Scarica', () => A.downloadEntries(dirname(path), [entry]), '.primary') : null,
        entry.type === 'file' && small ? btn('Apri comunque come testo', () => load('edit')) : null)))
  }

  function showDenied() {
    body.replaceChildren(h('div.facts-panel', null,
      h('h2', null, 'Non puoi leggere questo file'),
      h('p', null, `Appartiene a ${entry.owner} (gruppo ${entry.group}) con permessi ${entry.perms}: l'utente ubuntu non ha il permesso di lettura.`),
      factsList()))
  }

  function factsList() {
    const dl = h('dl.facts')
    const add = (k, v, mono) => dl.append(h('dt', null, k), h(`dd${mono ? '.mono' : ''}`, null, v))
    add('Dimensione', size(entry.size))
    add('Modificato', dateLong(entry.mtime))
    add('Proprietario', `${entry.owner}:${entry.group}`)
    add('Permessi', `${entry.perms} (${entry.mode})`, true)
    return dl
  }

  function fileMenu() {
    if (!entry) return
    A.itemMenu(entry, { isOpen: true, openAs: (_e, mode) => load(mode) })
  }

  offs.push(on('settings', (patch) => {
    if ('editor' in patch && editor) body.style.setProperty('--code-size', `${state.settings.editor.fontSize}px`)
  }))

  renderHeader()
  load()

  // Last chance to keep unsaved edits (closing the file, the app going to the background).
  function flush() {
    clearTimeout(draftTimer)
    if (!editor?.isDirty()) return
    drafts.put({ path, content: editor.getText(), base: editor.getBaseText(), etag: text.etag, savedAt: Date.now() })
    if (!state.drafts.has(path)) {
      state.drafts.add(path)
      emit('drafts')
    }
  }

  return {
    path,
    get dirty() { return editor?.isDirty() ?? false },
    reload: (mode) => load(mode),
    flush,
    destroy() {
      destroyed = true
      flush()
      teardownView()
      offs.forEach((off) => off())
    },
  }
}
