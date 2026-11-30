import { api } from './api.js'
import { on, emit } from './state.js'
import { choose, openSheet } from './sheets.js'
import { toast } from './toast.js'
import { h, icon } from './dom.js'
import { size, basename } from './format.js'

// Files go up in chunks (Cloudflare refuses bodies over 100 MB); each chunk is
// retried, and a lost chunk resumes from what the server says it has.
const items = []
let active = 0
const PARALLEL = 2
let policy = null // conflict answer applied to the rest of a batch

export function uploadFiles(list, dir) {
  const batch = []
  for (const { file, relPath } of list) {
    const it = { id: Math.random().toString(36).slice(2), file, dir, relPath, name: file.name, size: file.size, sent: 0, state: 'queued', error: null }
    items.push(it)
    batch.push(it)
  }
  policy = null
  changed()
  pump()
  return batch
}

export function summary() {
  const live = items.filter((i) => i.state === 'queued' || i.state === 'uploading' || i.state === 'conflict')
  const total = live.reduce((a, i) => a + i.size, 0)
  const sent = live.reduce((a, i) => a + i.sent, 0)
  return { live: live.length, failed: items.filter((i) => i.state === 'error').length, pct: total ? Math.round((sent / total) * 100) : 0 }
}

function changed() {
  emit('uploads', summary())
}

function pump() {
  while (active < PARALLEL) {
    const next = items.find((i) => i.state === 'queued')
    if (!next) return
    active++
    next.state = 'uploading'
    run(next).finally(() => {
      active--
      changed()
      pump()
      if (!items.some((i) => i.state === 'queued' || i.state === 'uploading')) finished()
    })
  }
}

function finished() {
  const done = items.filter((i) => i.state === 'done')
  const failed = items.filter((i) => i.state === 'error')
  if (done.length) toast(done.length === 1 ? `Caricato ${done[0].name}` : `Caricati ${done.length} file`)
  if (failed.length) toast(`${failed.length === 1 ? '1 file non caricato' : `${failed.length} file non caricati`}: apri Carica per riprovare.`, { kind: 'error' })
  for (const d of done) items.splice(items.indexOf(d), 1)
  emit('refresh')
  changed()
}

function putChunk(it, offset, blob) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    it.xhr = xhr
    xhr.open('PUT', `/api/upload/${it.serverId}?offset=${offset}`)
    xhr.setRequestHeader('X-Filebox', '1')
    xhr.upload.onprogress = (e) => {
      it.sent = offset + e.loaded
      changed()
    }
    xhr.onload = () => {
      let body = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch { /* not JSON */ }
      if (xhr.status === 200) resolve(body)
      else reject(Object.assign(new Error(body?.error?.message || `Errore ${xhr.status}`), { status: xhr.status, code: body?.error?.code }))
    }
    xhr.onerror = () => reject(Object.assign(new Error('Connessione interrotta.'), { status: 0 }))
    xhr.onabort = () => reject(Object.assign(new Error('Annullato.'), { code: 'aborted' }))
    xhr.send(blob)
  })
}

async function run(it) {
  try {
    if (!it.serverId) {
      const init = await api.uploadInit({ dir: it.dir, name: it.name, relPath: it.relPath, size: it.size, mtime: it.file.lastModified })
      it.serverId = init.id
      it.chunk = init.chunkBytes
    }
    let offset = it.sent
    let tries = 0
    while (offset < it.size) {
      if (it.state === 'canceled') return
      const end = Math.min(it.size, offset + it.chunk)
      try {
        const r = await putChunk(it, offset, it.file.slice(offset, end))
        offset = r.received
        it.sent = offset
        tries = 0
      } catch (err) {
        if (err.code === 'aborted' || it.state === 'canceled') return
        if (++tries > 4) throw err
        await new Promise((r) => setTimeout(r, 800 * tries))
        // Ask the server where it got to, then continue from there.
        const st = await api.uploadStatus(it.serverId)
        offset = st.received
        it.sent = offset
      }
      changed()
    }
    await finish(it)
  } catch (err) {
    if (it.state === 'canceled') return
    it.state = 'error'
    it.error = err.status === 404 || err.code === 'upload_gone' ? 'Caricamento scaduto: riprova.' : err.message
    if (err.code === 'upload_gone') it.serverId = null
  }
}

async function finish(it, conflict = 'fail') {
  try {
    await api.uploadFinish(it.serverId, conflict)
    it.state = 'done'
    it.sent = it.size
  } catch (err) {
    if (err.code !== 'exists') throw err
    let answer = policy
    if (!answer) {
      it.state = 'conflict'
      changed()
      const r = await choose({
        title: `${it.name} esiste già`,
        message: `In ${basename(it.dir) || '/'} c'è già un file con questo nome. Con «Sostituisci» quello attuale va nel cestino.`,
        choices: [{ value: 'skip', label: 'Salta' }, { value: 'rename', label: 'Tieni entrambi' }, { value: 'replace', label: 'Sostituisci', kind: 'primary' }],
        cancel: null,
        checkbox: items.filter((i) => i.state === 'queued' || i.state === 'uploading').length > 1 ? { label: 'Usa per tutti i file di questo caricamento' } : null,
      })
      answer = r?.value || 'skip'
      if (r?.checked) policy = answer
    }
    if (answer === 'skip') {
      await api.uploadAbort(it.serverId).catch(() => {})
      it.state = 'canceled'
      items.splice(items.indexOf(it), 1)
      return
    }
    it.state = 'uploading'
    return finish(it, answer)
  }
}

function cancel(it) {
  it.state = 'canceled'
  it.xhr?.abort()
  if (it.serverId) api.uploadAbort(it.serverId).catch(() => {})
  items.splice(items.indexOf(it), 1)
  changed()
}

function retry(it) {
  it.state = 'queued'
  it.error = null
  changed()
  pump()
}

export function showUploads() {
  const body = h('div.sheet-bd')
  const render = () => {
    body.replaceChildren()
    if (!items.length) {
      body.append(h('p.hint', { style: 'padding:8px 10px 14px' }, 'Nessun caricamento in corso.'))
      return
    }
    body.append(h('div.up-list', null, items.map((it) => {
      const pct = it.size ? Math.round((it.sent / it.size) * 100) : 100
      const status = it.state === 'error' ? it.error
        : it.state === 'conflict' ? 'In attesa di una scelta'
          : it.state === 'queued' ? `In coda · ${size(it.size)}`
            : `${size(it.sent)} di ${size(it.size)} · ${pct}%`
      return h(`div.up-i${it.state === 'done' ? '.done' : ''}`, null,
        h('span.n.ell', null, it.relPath || it.name),
        it.state === 'error'
          ? h('button.ib', { type: 'button', 'aria-label': 'Riprova', title: 'Riprova', on: { click: () => retry(it) } }, icon('refresh'))
          : h('button.ib', { type: 'button', 'aria-label': 'Annulla', title: 'Annulla', on: { click: () => cancel(it) } }, icon('close')),
        h(`span.s${it.state === 'error' ? '.err' : ''}`, null, `${status} → ${it.dir}`),
        h('span.bar', null, h('i', { style: `width:${pct}%` })))
    })))
  }
  render()
  const off = on('uploads', render)
  openSheet({ title: 'Caricamenti', body, onClose: off })
}


// Drag and drop of files and whole folders (desktop browsers).
export async function filesFromDrop(dataTransfer) {
  const out = []
  const entries = [...dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean)
  if (!entries.length) return [...dataTransfer.files].map((file) => ({ file }))
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej))
      out.push({ file, relPath: prefix ? `${prefix}/${file.name}` : undefined })
    } else if (entry.isDirectory) {
      const reader = entry.createReader()
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej))
        if (!batch.length) break
        for (const child of batch) await walk(child, path)
      }
    }
  }
  for (const e of entries) await walk(e, '')
  return out
}

export function pickFiles({ directory = false } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', multiple: true, style: 'display:none' })
    if (directory) input.webkitdirectory = true
    input.addEventListener('change', () => {
      resolve([...input.files].map((file) => ({ file, relPath: directory ? file.webkitRelativePath : undefined })))
      input.remove()
    })
    input.addEventListener('cancel', () => {
      resolve([])
      input.remove()
    })
    document.body.append(input)
    input.click()
  })
}

export const hasUploads = () => items.length > 0
