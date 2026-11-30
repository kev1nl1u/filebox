import { api, rawUrl, archiveUrl, download, waitJob } from './api.js'
import { state, emit } from './state.js'
import { menu, prompt, confirm, choose, openSheet } from './sheets.js'
import { toast, toastError } from './toast.js'
import { h } from './dom.js'
import { basename, dirname, join, size, dateLong, count, number, tildify } from './format.js'
import { kind } from './filetypes.js'

const refresh = () => emit('refresh')
const plural = (n, one, many) => (n === 1 ? one : `${n} ${many}`)

export function validateName(v, dir, current) {
  if (!v) return 'Scrivi un nome.'
  if (v.includes('/')) return 'Il nome non può contenere "/".'
  if (v === '.' || v === '..') return 'Nome non valido.'
  if (v !== current && state.folder?.dir.path === dir && state.folder.entries.some((e) => e.name === v)) {
    return 'In questa cartella c\'è già un elemento con questo nome.'
  }
  return null
}

export async function newFolder(dir) {
  const name = await prompt({ title: 'Nuova cartella', subtitle: dir, label: 'Nome', confirm: 'Crea', validate: (v) => validateName(v, dir) })
  if (!name) return null
  try {
    await api.mkdir(join(dir, name))
    refresh()
    return join(dir, name)
  } catch (err) {
    toastError(err)
    return null
  }
}

export async function newFile(dir) {
  const name = await prompt({ title: 'Nuovo file', subtitle: dir, label: 'Nome, con estensione', value: '', confirm: 'Crea', validate: (v) => validateName(v, dir) })
  if (!name) return null
  try {
    await api.write({ path: join(dir, name), content: '', create: true })
    refresh()
    return join(dir, name)
  } catch (err) {
    toastError(err)
    return null
  }
}

export async function renameItem(entry) {
  const dot = entry.type === 'file' ? entry.name.lastIndexOf('.') : -1
  const dir = dirname(entry.path)
  const name = await prompt({
    title: 'Rinomina', subtitle: tildify(entry.path, state.me?.home), value: entry.name, confirm: 'Rinomina',
    select: [0, dot > 0 ? dot : entry.name.length], validate: (v) => validateName(v, dir, entry.name),
  })
  if (!name || name === entry.name) return null
  try {
    const res = await api.move([{ from: entry.path, to: join(dir, name) }])
    if (res.failed.length) throw new Error(res.failed[0].message)
    emit('moved', res.done)
    refresh()
    toast(`Rinominato in ${name}`)
    return res.done[0].to
  } catch (err) {
    toastError(err)
    return null
  }
}

export async function trashItems(entries) {
  try {
    const res = await api.trash(entries.map((e) => e.path))
    if (res.done.length) {
      emit('trashed', res.done.map((d) => d.originalPath))
      refresh()
      toast(res.done.length === 1 ? `${res.done[0].name} è nel cestino` : `${res.done.length} elementi nel cestino`, {
        action: { label: 'Annulla', onClick: () => restoreIds(res.done.map((d) => d.id)) },
      })
    }
    const permanent = res.failed.filter((f) => f.code === 'cross_device' || f.code === 'contains_trash')
    for (const f of res.failed) if (!permanent.includes(f)) toast(`${basename(f.path)}: ${f.message}`, { kind: 'error' })
    if (permanent.length) {
      const ok = await confirm({
        title: 'Il cestino non può accoglierli',
        message: `${permanent.map((f) => basename(f.path)).join(', ')}: ${permanent[0].message} Eliminarli definitivamente?`,
        confirm: 'Elimina definitivamente', danger: true,
      })
      if (ok) await deleteItems(permanent.map((f) => ({ path: f.path, name: basename(f.path) })), true)
    }
    return res
  } catch (err) {
    toastError(err)
    return null
  }
}

async function restoreIds(ids) {
  try {
    const r = await api.restore(ids)
    for (const f of r.failed) toast(f.message, { kind: 'error' })
    if (r.done.length) toast(r.done.length === 1 ? 'Ripristinato' : `${r.done.length} elementi ripristinati`)
    refresh()
  } catch (err) {
    toastError(err)
  }
}

export async function deleteItems(entries, confirmed = false) {
  if (!confirmed) {
    const ok = await confirm({
      title: entries.length === 1 ? `Eliminare ${entries[0].name}?` : `Eliminare ${entries.length} elementi?`,
      message: 'Non passa dal cestino: non si potrà recuperare.',
      confirm: 'Elimina definitivamente', danger: true,
    })
    if (!ok) return
  }
  try {
    const t = toast('Elimino…', { timeout: 0 })
    const job = await waitJob(await api.remove(entries.map((e) => e.path)))
    t.close()
    for (const e of job.errors) toast(`${basename(e.path)}: ${e.message}`, { kind: 'error' })
    const ok = entries.length - job.errors.length
    if (ok > 0) toast(ok === 1 && entries.length === 1 ? `${entries[0].name} eliminato` : `${ok} elementi eliminati`)
    emit('trashed', entries.map((e) => e.path))
    refresh()
  } catch (err) {
    toastError(err)
  }
}

export function startClipboard(op, entries) {
  state.clipboard = { op, items: entries }
  state.selecting = false
  state.selected.clear()
  emit('selection')
  emit('clipboard')
  toast(op === 'move' ? 'Apri la cartella di destinazione e tocca «Sposta qui».' : 'Apri la cartella di destinazione e tocca «Copia qui».')
}

export function cancelClipboard() {
  state.clipboard = null
  emit('clipboard')
}

export async function pasteClipboard(dir) {
  const { op, items } = state.clipboard
  const pairs = items.map((e) => ({ from: e.path, to: join(dir, e.name) }))
  if (op === 'move' && pairs.every((p) => p.from === p.to)) {
    toast('Sono già in questa cartella.')
    return
  }
  const here = state.folder?.dir.path === dir ? new Set(state.folder.entries.map((e) => e.name)) : new Set()
  const clash = pairs.filter((p) => here.has(basename(p.to)) && p.from !== p.to)
  let overwrite = false
  if (clash.length) {
    const r = await choose({
      title: clash.length === 1 ? `${basename(clash[0].to)} esiste già qui` : `${clash.length} nomi esistono già qui`,
      message: 'Con «Sostituisci» le versioni attuali vanno nel cestino.',
      choices: [{ value: 'keep', label: 'Tieni entrambi' }, { value: 'replace', label: 'Sostituisci', kind: 'primary' }],
    })
    if (!r) return
    if (r.value === 'replace') overwrite = true
    else clash.forEach((p) => { p.autoRename = true })
  }
  try {
    if (op === 'move') {
      const res = await api.move(pairs, overwrite)
      for (const f of res.failed) toast(`${basename(f.from)}: ${f.message}`, { kind: 'error' })
      if (res.done.length) {
        emit('moved', res.done)
        toast(`${plural(res.done.length, 'Spostato', 'elementi spostati')} in ${basename(dir) || '/'}`)
      }
    } else {
      pairs.forEach((p) => {
        if (p.from === p.to) p.autoRename = true
      })
      const t = toast('Copio…', { timeout: 0 })
      const job = await waitJob(await api.copy(pairs, overwrite), (j) => t.update(`Copio… ${j.done}/${j.total}`))
      t.close()
      for (const e of job.errors) toast(`${basename(e.path)}: ${e.message}`, { kind: 'error' })
      const n = job.result?.done?.length || 0
      if (n) toast(`${plural(n, 'Copiato', 'elementi copiati')} in ${basename(dir) || '/'}`)
    }
  } catch (err) {
    toastError(err)
  }
  state.clipboard = null
  emit('clipboard')
  refresh()
}

export async function duplicate(entry) {
  try {
    const t = toast('Duplico…', { timeout: 0 })
    const job = await waitJob(await api.copy([{ from: entry.path, to: entry.path, autoRename: true }]))
    t.close()
    if (job.errors.length) throw new Error(job.errors[0].message)
    toast(`Creato ${basename(job.result.done[0].to)}`)
    refresh()
  } catch (err) {
    toastError(err)
  }
}

export function downloadEntries(dir, entries, format = 'zip') {
  if (entries.length === 1 && entries[0].type === 'file') {
    download(rawUrl(entries[0].path, true))
    return
  }
  download(archiveUrl(dir, entries.map((e) => e.name), format))
  toast('Preparo l\'archivio: lo scaricamento parte tra poco.')
}

export async function copyPath(p) {
  try {
    await navigator.clipboard.writeText(p)
    toast('Percorso copiato')
  } catch {
    const field = h('input.field.mono', { value: p, readOnly: true, id: 'copy-path' })
    openSheet({ title: 'Percorso', body: h('div.sheet-bd.pad', null, field, h('p.hint', null, 'Selezionalo e copialo a mano.')) })
    requestAnimationFrame(() => field.select())
  }
}

const TYPE_LABEL = {
  dir: 'Cartella', code: 'Codice o configurazione', text: 'Testo', log: 'Log', image: 'Immagine', video: 'Video',
  audio: 'Audio', archive: 'Archivio', pdf: 'PDF', file: 'File', broken: 'Collegamento interrotto', other: 'File speciale',
}

export function showDetails(entry) {
  const facts = h('dl.facts')
  const add = (k, v, mono) => facts.append(h('dt', null, k), h(`dd${mono ? '.mono' : ''}`, null, v))
  add('Percorso', entry.path, true)
  add('Tipo', entry.special ? `${TYPE_LABEL.other} (${entry.special})` : TYPE_LABEL[kind(entry)])
  if (entry.type === 'file') add('Dimensione', `${size(entry.size)} · ${number(entry.size)} byte`)
  if (entry.type === 'dir') {
    add('Contenuto', entry.count !== undefined ? count(entry.count) : '—')
    const out = h('dd', null)
    const btn = h('button.btn', { type: 'button', on: { click: async () => {
      btn.disabled = true
      btn.textContent = 'Calcolo…'
      try {
        const r = await api.du(entry.path)
        out.replaceChildren(`${size(r.bytes)}${r.partial ? ' (alcune sottocartelle non leggibili)' : ''}`)
      } catch (err) {
        out.replaceChildren(err.message)
      }
    } } }, 'Calcola')
    out.append(btn)
    facts.append(h('dt', null, 'Spazio occupato'), out)
  }
  add('Modificato', dateLong(entry.mtime))
  add('Proprietario', `${entry.owner} · gruppo ${entry.group}`)
  add('Permessi', `${entry.perms} (${entry.mode})`, true)
  if (entry.link !== undefined) add('Collegamento a', entry.link, true)
  const can = [entry.readable && 'lettura', entry.writable && 'scrittura'].filter(Boolean).join(' e ')
  add('Per l\'utente ubuntu', can || 'nessun accesso')
  const sheet = openSheet({
    title: entry.name, body: h('div.sheet-bd.pad', null, facts),
    footer: h('footer.sheet-ft', null, h('button.btn', { type: 'button', on: { click: () => sheet.close() } }, 'Chiudi')),
  })
}

// Actions for one entry: long press in a list, or "⋯" on an open file.
export function itemMenu(entry, { open, openAs, isOpen = false } = {}) {
  const k = kind(entry)
  const dir = dirname(entry.path)
  const isFile = entry.type === 'file'
  return menu({
    title: entry.name, subtitle: tildify(entry.path, state.me?.home), mono: true,
    items: [
      !isOpen && { icon: entry.type === 'dir' ? 'folder' : 'eye', label: 'Apri', action: () => open?.(entry) },
      isFile && k !== 'log' && k !== 'image' && k !== 'video' && k !== 'audio' && k !== 'pdf' && openAs && { icon: 'follow', label: 'Apri dalla fine', action: () => openAs(entry, 'tail') },
      isFile && (k === 'log' || k === 'file' || k === 'archive' || k === 'image' || k === 'pdf') && openAs && { icon: 'code', label: 'Apri come testo', action: () => openAs(entry, 'edit') },
      { sep: true },
      { icon: 'rename', label: 'Rinomina', hint: 'F2', disabled: !state.folder && !isOpen, action: () => renameItem(entry) },
      { icon: 'move', label: 'Sposta in…', action: () => startClipboard('move', [entry]) },
      { icon: 'copy', label: 'Copia in…', action: () => startClipboard('copy', [entry]) },
      { icon: 'plus', label: 'Duplica', action: () => duplicate(entry) },
      { icon: 'download', label: entry.type === 'dir' ? 'Scarica come .zip' : 'Scarica', action: () => downloadEntries(dir, [entry]) },
      entry.type === 'dir' && { icon: 'download', label: 'Scarica come .tar.gz', action: () => downloadEntries(dir, [entry], 'tgz') },
      { icon: 'copy', label: 'Copia percorso', action: () => copyPath(entry.path) },
      { icon: 'info', label: 'Dettagli', action: () => showDetails(entry) },
      { sep: true },
      { icon: 'trash', label: 'Sposta nel cestino', hint: 'Canc', danger: true, action: () => trashItems([entry]) },
      { icon: 'close', label: 'Elimina definitivamente', danger: true, action: () => deleteItems([entry]) },
    ],
  })
}
