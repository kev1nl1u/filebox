import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { config } from './config.js'

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body))
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
  })
  res.end(data)
}

export async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'body_too_large', 'Richiesta troppo grande.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function readJson(req, limit = 1024 * 1024) {
  const type = req.headers['content-type'] || ''
  if (!type.startsWith('application/json')) throw new HttpError(415, 'json_required', 'Serve un corpo JSON.')
  const raw = await readBody(req, limit)
  try {
    return JSON.parse(raw.toString('utf8') || '{}')
  } catch {
    throw new HttpError(400, 'bad_json', 'JSON non valido.')
  }
}

export const randomId = () => Date.now().toString(36) + crypto.randomBytes(6).toString('hex')

// Turns a Node fs error into something the interface can explain in place.
export function fsError(err, p) {
  if (err instanceof HttpError) return err
  const where = p ? ` (${p})` : ''
  switch (err.code) {
    case 'ENOENT': return new HttpError(404, 'not_found', `Non esiste${where}.`)
    case 'EACCES':
    case 'EPERM': return new HttpError(403, 'permission', `Permesso negato all'utente ubuntu${where}.`)
    case 'EEXIST': return new HttpError(409, 'exists', `Esiste già${where}.`)
    case 'ENOTDIR': return new HttpError(400, 'not_dir', `Non è una cartella${where}.`)
    case 'EISDIR': return new HttpError(400, 'is_dir', `È una cartella${where}.`)
    case 'ENOTEMPTY': return new HttpError(409, 'not_empty', `La cartella non è vuota${where}.`)
    case 'EXDEV': return new HttpError(409, 'cross_device', `Si trova su un altro disco${where}.`)
    case 'ENOSPC': return new HttpError(507, 'no_space', 'Disco pieno.')
    case 'EROFS': return new HttpError(403, 'read_only_fs', `File system in sola lettura${where}.`)
    case 'EBUSY': return new HttpError(409, 'busy', `In uso da un altro processo${where}.`)
    case 'ENAMETOOLONG': return new HttpError(400, 'name_too_long', 'Nome troppo lungo.')
    case 'ELOOP': return new HttpError(400, 'loop', `Troppi collegamenti simbolici${where}.`)
    default: return err
  }
}

// Every path from the client is absolute; normalize removes "." and "..".
export function userPath(input) {
  if (typeof input !== 'string' || !input.startsWith('/') || input.includes('\0') || input.length > 4096) {
    throw new HttpError(400, 'bad_path', 'Percorso non valido.')
  }
  const p = input.length > 1 ? path.posix.normalize(input).replace(/\/+$/, '') || '/' : '/'
  if (!isInsideRoot(p)) throw new HttpError(403, 'outside_root', 'Fuori dalla cartella consentita.')
  return p
}

export function isInsideRoot(p) {
  return config.root === '/' || p === config.root || p.startsWith(config.root + '/')
}

// With a narrower root, symlinks must not lead outside of it.
export async function assertRealInsideRoot(p) {
  if (config.root === '/') return
  const real = await fs.realpath(p)
  if (!isInsideRoot(real)) throw new HttpError(403, 'outside_root', 'Il collegamento porta fuori dalla cartella consentita.')
}

export function validName(name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || name.includes('/') || name.includes('\0') ||
      Buffer.byteLength(name) > 255) {
    throw new HttpError(400, 'bad_name', 'Nome non valido: niente "/" e niente nomi vuoti.')
  }
  return name
}

export async function exists(p) {
  try {
    await fs.lstat(p)
    return true
  } catch (err) {
    if (err.code === 'ENOENT') return false
    throw err
  }
}

// "nome copia.ext", "nome copia 2.ext", ... like Finder does, in Italian.
export async function uniqueName(dir, name, suffix = 'copia') {
  const dot = name.lastIndexOf('.')
  const hasExt = dot > 0
  const base = hasExt ? name.slice(0, dot) : name
  const ext = hasExt ? name.slice(dot) : ''
  for (let i = 1; i < 1000; i++) {
    const candidate = `${base} ${suffix}${i > 1 ? ' ' + i : ''}${ext}`
    if (!(await exists(path.join(dir, candidate)))) return candidate
  }
  throw new HttpError(409, 'exists', 'Troppe copie con lo stesso nome.')
}

const ME = {
  uid: process.getuid(),
  gids: new Set([process.getgid(), ...process.getgroups()]),
}

// POSIX permission check from stat data, without an extra syscall per entry.
export function can(st, bit) {
  if (ME.uid === 0) return true
  if (st.uid === ME.uid) return Boolean(st.mode & (bit << 6))
  if (ME.gids.has(st.gid)) return Boolean(st.mode & (bit << 3))
  return Boolean(st.mode & bit)
}

export function permString(mode) {
  const chars = 'rwxrwxrwx'
  let out = ''
  for (let i = 0; i < 9; i++) out += mode & (1 << (8 - i)) ? chars[i] : '-'
  if (mode & 0o4000) out = out.slice(0, 2) + (out[2] === 'x' ? 's' : 'S') + out.slice(3)
  if (mode & 0o2000) out = out.slice(0, 5) + (out[5] === 'x' ? 's' : 'S') + out.slice(6)
  if (mode & 0o1000) out = out.slice(0, 8) + (out[8] === 'x' ? 't' : 'T')
  return out
}

let ids = { at: 0, users: new Map(), groups: new Map() }

async function loadIds() {
  if (Date.now() - ids.at < 10 * 60 * 1000) return
  const users = new Map()
  const groups = new Map()
  try {
    for (const line of (await fs.readFile('/etc/passwd', 'utf8')).split('\n')) {
      const f = line.split(':')
      if (f.length > 2) users.set(Number(f[2]), f[0])
    }
    for (const line of (await fs.readFile('/etc/group', 'utf8')).split('\n')) {
      const f = line.split(':')
      if (f.length > 2) groups.set(Number(f[2]), f[0])
    }
  } catch { /* names are cosmetic; numeric ids still work */ }
  ids = { at: Date.now(), users, groups }
}

export async function idNames() {
  await loadIds()
  return {
    user: (uid) => ids.users.get(uid) ?? String(uid),
    group: (gid) => ids.groups.get(gid) ?? String(gid),
  }
}

export const etagOf = (st) => `${st.ino.toString(36)}-${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}`

// Bounded concurrency for fan-out over directory entries.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}
