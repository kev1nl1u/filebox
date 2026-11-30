import { emit } from './state.js'

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

const enc = encodeURIComponent

async function request(method, url, { json, body, signal } = {}) {
  const init = { method, credentials: 'same-origin', redirect: 'manual', headers: {}, signal }
  // The app header lets the server tell its own requests from forged cross-site ones.
  if (method !== 'GET') init.headers['X-Filebox'] = '1'
  if (json !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(json)
  } else if (body !== undefined) {
    init.body = body
  }
  let res
  try {
    res = await fetch(url, init)
  } catch (err) {
    if (err.name === 'AbortError') throw err
    emit('net', 'offline')
    throw new ApiError(0, 'offline', 'Server non raggiungibile: controlla la connessione.')
  }
  // An expired Google session makes Caddy redirect to the login page.
  if (res.type === 'opaqueredirect' || res.status === 401) {
    emit('net', 'session')
    throw new ApiError(401, 'session', 'Sessione scaduta: accedi di nuovo.')
  }
  emit('net', 'ok')
  const data = (res.headers.get('content-type') || '').includes('application/json') ? await res.json().catch(() => null) : null
  if (!res.ok) {
    const e = data?.error
    throw new ApiError(res.status, e?.code || `http_${res.status}`, e?.message || `Errore del server (${res.status}).`, e?.details)
  }
  return data
}

const get = (url, opts) => request('GET', url, opts)
const post = (url, json) => request('POST', url, { json })

export const api = {
  me: () => get('/api/me'),
  settings: () => get('/api/settings'),
  saveSettings: (patch) => request('PUT', '/api/settings', { json: patch }),
  list: (path, signal) => get(`/api/list?path=${enc(path)}`, { signal }),
  stat: (path) => get(`/api/stat?path=${enc(path)}`),
  open: (path, as, signal) => get(`/api/open?path=${enc(path)}${as ? `&as=${as}` : ''}`, { signal }),
  range: (path, { start, end, align } = {}) =>
    get(`/api/range?path=${enc(path)}${start !== undefined ? `&start=${start}` : ''}${end !== undefined ? `&end=${end}` : ''}${align ? '&align=1' : ''}`),
  search: (path, q, hidden, signal) => get(`/api/search?path=${enc(path)}&q=${enc(q)}&hidden=${hidden ? 1 : 0}`, { signal }),
  du: (path) => get(`/api/du?path=${enc(path)}`),
  describe: (path) => get(`/api/describe?path=${enc(path)}`),
  write: (body) => post('/api/write', body),
  mkdir: (path) => post('/api/mkdir', { path }),
  touch: (path) => post('/api/touch', { path }),
  move: (items, overwrite = false) => post('/api/move', { items, overwrite }),
  copy: (items, overwrite = false) => post('/api/copy', { items, overwrite }),
  remove: (paths) => post('/api/delete', { paths }),
  trash: (paths) => post('/api/trash', { paths }),
  trashList: () => get('/api/trash'),
  restore: (ids, mode = 'fail') => post('/api/trash/restore', { ids, mode }),
  purge: (ids) => post('/api/trash/purge', ids === 'all' ? { all: true } : { ids }),
  uploadInit: (body) => post('/api/upload', body),
  uploadStatus: (id) => get(`/api/upload/${id}`),
  uploadFinish: (id, conflict) => post(`/api/upload/${id}/finish`, { conflict }),
  uploadAbort: (id) => request('DELETE', `/api/upload/${id}`),
  job: (id) => get(`/api/jobs/${id}`),
  sys: (params, signal) => get(`/api/sys?${new URLSearchParams(params)}`, { signal }),
  sysGroup: (id) => get(`/api/sys/group?id=${enc(id)}`),
  sysProc: (pid, start) => get(`/api/sys/proc?pid=${pid}&start=${start}`),
  signal: (pid, start, signal) => post('/api/sys/signal', { pid, start, signal }),
  container: (id, action) => post('/api/sys/container', { id, action }),
}

export const rawUrl = (path, download) => `/api/raw?path=${enc(path)}${download ? '&download=1' : ''}`
export const archiveUrl = (dir, names, format) =>
  `/api/archive?dir=${enc(dir)}${names.map((n) => `&name=${enc(n)}`).join('')}${format === 'tgz' ? '&format=tgz' : ''}`

export async function waitJob(job, onProgress) {
  let current = job
  while (current.state === 'running') {
    onProgress?.(current)
    await new Promise((r) => setTimeout(r, 600))
    current = await api.job(current.id)
  }
  return current
}

// Downloads go through a plain link so the browser streams them to disk.
export function download(url) {
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener'
  a.download = ''
  document.body.append(a)
  a.click()
  a.remove()
}
