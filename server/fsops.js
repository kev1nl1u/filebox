import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { config } from './config.js'
import { HttpError, fsError, can, permString, idNames, etagOf, mapLimit, randomId } from './util.js'

const VIRTUAL = ['/proc', '/sys', '/dev']
export const isVirtual = (p) => VIRTUAL.some((v) => p === v || p.startsWith(v + '/'))

const join = (dir, name) => (dir === '/' ? '/' + name : dir + '/' + name)

export const MEDIA = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg'],
  video: ['mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv'],
  audio: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'],
  pdf: ['pdf'],
}

export const extOf = (name) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

function mediaKind(name) {
  const ext = extOf(name)
  for (const [kind, exts] of Object.entries(MEDIA)) if (exts.includes(ext)) return kind
  return null
}

const isLogLike = (p) => /\.(log|out|err)(\.\d+)?$/i.test(p) || p.startsWith('/var/log/')

export async function entryFor(p, names, lst) {
  lst ??= await fs.lstat(p)
  let st = lst
  let link = null
  let broken = false
  if (lst.isSymbolicLink()) {
    link = await fs.readlink(p).catch(() => '?')
    try {
      st = await fs.stat(p)
    } catch {
      broken = true
    }
  }
  const type = broken ? 'broken' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'
  const e = {
    name: p === '/' ? '/' : path.posix.basename(p),
    path: p,
    type,
    size: type === 'file' ? st.size : null,
    mtime: Math.floor(st.mtimeMs),
    perms: permString(st.mode),
    mode: (st.mode & 0o7777).toString(8).padStart(4, '0'),
    owner: names.user(st.uid),
    group: names.group(st.gid),
    readable: can(st, 4),
    writable: can(st, 2),
  }
  if (link !== null) e.link = link
  if (type === 'dir') e.enterable = e.readable && can(st, 1)
  if (type === 'other') {
    e.special = st.isSocket() ? 'socket' : st.isFIFO() ? 'fifo' : st.isCharacterDevice() ? 'char' : st.isBlockDevice() ? 'block' : 'other'
  }
  return e
}

export async function stat(p) {
  try {
    return await entryFor(p, await idNames())
  } catch (err) {
    throw fsError(err, p)
  }
}

export async function list(dir) {
  const names = await idNames()
  let st
  let dirents
  try {
    st = await fs.stat(dir)
    if (!st.isDirectory()) throw new HttpError(400, 'not_dir', `Non è una cartella (${dir}).`)
    dirents = await fs.readdir(dir, { withFileTypes: true })
  } catch (err) {
    throw fsError(err, dir)
  }
  const entries = (await mapLimit(dirents, 64, async (d) => {
    try {
      return await entryFor(join(dir, d.name), names)
    } catch {
      return null // vanished between readdir and lstat
    }
  })).filter(Boolean)

  // Item counts make folders comparable at a glance; skipped where they would cost too much.
  const subdirs = entries.filter((e) => e.type === 'dir' && e.enterable)
  if (subdirs.length <= 400 && !isVirtual(dir)) {
    await mapLimit(subdirs, 32, async (e) => {
      try {
        e.count = (await fs.readdir(e.path)).length
      } catch { /* unreadable: no count */ }
    })
  }

  return {
    dir: {
      path: dir,
      name: dir === '/' ? '/' : path.posix.basename(dir),
      parent: dir === '/' ? null : path.posix.dirname(dir),
      writable: can(st, 2) && can(st, 1),
      owner: names.user(st.uid),
      group: names.group(st.gid),
      perms: permString(st.mode),
      mtime: Math.floor(st.mtimeMs),
      virtual: isVirtual(dir),
    },
    entries,
  }
}

async function readHead(p, n) {
  const fh = await fs.open(p, 'r')
  try {
    const buf = Buffer.alloc(n)
    const { bytesRead } = await fh.read(buf, 0, n, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

function run(cmd, args, { timeout = 5000, maxBytes = 64 * 1024 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
    child.stdout.on('data', (d) => {
      if (out.length < maxBytes) out += d
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ code: -1, out: '' })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out })
    })
  })
}

export async function describe(p) {
  const { out } = await run('file', ['-b', '--', p], { timeout: 3000 })
  return out.trim().slice(0, 240) || null
}

// One round trip decides how a file opens, and carries the text when it is the editor.
export async function open(p, as) {
  const names = await idNames()
  let e
  try {
    e = await entryFor(p, names)
  } catch (err) {
    throw fsError(err, p)
  }
  if (e.type === 'dir') return { entry: e, view: 'dir' }
  if (e.type !== 'file') return { entry: e, view: 'binary', description: e.special ? null : await describe(p) }
  if (!e.readable) return { entry: e, view: 'denied' }

  const kind = mediaKind(e.name)
  if (kind && as !== 'edit') return { entry: e, view: kind }

  let head
  try {
    head = await readHead(p, 8192)
  } catch (err) {
    throw fsError(err, p)
  }
  if (head.includes(0) && as !== 'edit') return { entry: e, view: 'binary', description: await describe(p) }

  const tooBig = e.size > config.maxEditBytes
  if (as === 'tail' || (as !== 'edit' && isLogLike(p)) || (tooBig && !isVirtual(p))) {
    return { entry: e, view: 'tail', tooBig }
  }
  return { entry: e, view: 'text', text: await readText(p) }
}

export async function readText(p) {
  let fh
  try {
    fh = await fs.open(p, 'r')
  } catch (err) {
    throw fsError(err, p)
  }
  try {
    const st = await fh.stat()
    const limit = config.maxEditBytes
    const chunks = []
    let total = 0
    // Read to EOF instead of trusting st.size: /proc files report 0.
    for (;;) {
      const buf = Buffer.allocUnsafe(Math.min(1 << 20, limit + 1 - total))
      const { bytesRead } = await fh.read(buf, 0, buf.length, null)
      if (!bytesRead) break
      chunks.push(buf.subarray(0, bytesRead))
      total += bytesRead
      if (total > limit) throw new HttpError(413, 'too_large', 'Troppo grande per l\'editor: aprilo dalla fine.')
    }
    let buf = Buffer.concat(chunks, total)
    const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
    if (bom) buf = buf.subarray(3)
    let content
    let encoding = 'utf-8'
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    } catch {
      // Latin-1 maps every byte to one character, so unknown encodings round-trip intact.
      content = buf.toString('latin1')
      encoding = 'latin1'
    }
    const crlf = (content.match(/\r\n/g) || []).length
    const lf = (content.match(/\n/g) || []).length - crlf
    return {
      content,
      encoding,
      bom,
      eol: crlf > lf ? 'crlf' : 'lf',
      etag: etagOf(st),
      size: st.size,
      mtime: Math.floor(st.mtimeMs),
    }
  } finally {
    await fh.close()
  }
}

// Byte ranges for the tail view: the end of a log first, earlier chunks on demand,
// appended bytes while following.
export async function readRange(p, { start, end, align }) {
  let fh
  try {
    fh = await fs.open(p, 'r')
  } catch (err) {
    throw fsError(err, p)
  }
  try {
    const st = await fh.stat()
    const size = st.size
    if (!Number.isFinite(end) || end > size) end = size
    if (!Number.isFinite(start)) start = Math.max(0, end - 256 * 1024)
    if (start > size) return { text: '', start: size, end: size, size, reset: true }
    start = Math.max(0, Math.min(start, end))
    if (end - start > config.maxRangeBytes) start = end - config.maxRangeBytes
    const buf = Buffer.alloc(end - start)
    const { bytesRead } = await fh.read(buf, 0, buf.length, start)
    let data = buf.subarray(0, bytesRead)
    let from = start
    if (align && start > 0) {
      const nl = data.indexOf(10)
      if (nl >= 0 && nl < data.length - 1) {
        data = data.subarray(nl + 1)
        from = start + nl + 1
      }
    }
    return { text: data.toString('utf8'), start: from, end: start + bytesRead, size, mtime: Math.floor(st.mtimeMs) }
  } finally {
    await fh.close()
  }
}

export async function writeText(p, { content, encoding = 'utf-8', bom = false, eol = 'lf', baseEtag, force = false, create = false }) {
  if (typeof content !== 'string') throw new HttpError(400, 'bad_content', 'Contenuto mancante.')
  let st = null
  try {
    st = await fs.stat(p)
  } catch (err) {
    if (err.code !== 'ENOENT') throw fsError(err, p)
  }
  if (create && st) throw new HttpError(409, 'exists', 'Esiste già un file con questo nome.')
  if (!create && !st) throw new HttpError(409, 'gone', 'Il file non c\'è più sul server: è stato spostato o eliminato.')
  if (st && !st.isFile()) throw new HttpError(400, 'not_file', 'Non è un file normale.')
  if (st && baseEtag && !force && etagOf(st) !== baseEtag) {
    throw new HttpError(409, 'conflict', 'Il file è cambiato sul server dopo che l\'hai aperto.',
      { etag: etagOf(st), mtime: Math.floor(st.mtimeMs), size: st.size })
  }

  const text = eol === 'crlf' ? content.replace(/\r?\n/g, '\r\n') : content
  let buf
  if (encoding === 'latin1') {
    if (/[^\x00-\xff]/.test(text)) {
      throw new HttpError(422, 'not_latin1', 'Il file è in Latin-1 e alcuni caratteri inseriti non si possono salvare.')
    }
    buf = Buffer.from(text, 'latin1')
  } else {
    buf = Buffer.from(text, 'utf8')
  }
  if (bom) buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), buf])

  try {
    await saveFile(p, buf, st)
    const ns = await fs.stat(p)
    return { etag: etagOf(ns), size: ns.size, mtime: Math.floor(ns.mtimeMs) }
  } catch (err) {
    throw fsError(err, p)
  }
}

// Write a sibling temp file and rename it over the original, so a crash never
// leaves half a file. Files owned by someone else, or hard-linked, are written
// in place instead: a rename would change their owner or break the link.
async function saveFile(p, buf, st) {
  const target = st ? await fs.realpath(p) : p
  if (st && (st.uid !== process.getuid() || st.nlink > 1)) return writeInPlace(target, buf)
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.filebox-${randomId()}.tmp`)
  let fh
  try {
    fh = await fs.open(tmp, 'wx', st ? st.mode & 0o777 : 0o666)
  } catch (err) {
    if (st && ['EACCES', 'EPERM', 'EROFS'].includes(err.code)) return writeInPlace(target, buf)
    throw err
  }
  try {
    await fh.writeFile(buf)
    await fh.sync()
    await fh.close()
    if (st) await fs.chmod(tmp, st.mode & 0o7777).catch(() => fs.chmod(tmp, st.mode & 0o777))
    await fs.rename(tmp, target)
  } catch (err) {
    await fh.close().catch(() => {})
    await fs.rm(tmp, { force: true })
    throw err
  }
}

async function writeInPlace(target, buf) {
  const fh = await fs.open(target, 'r+')
  try {
    await fh.truncate(0)
    await fh.write(buf, 0, buf.length, 0)
    await fh.sync()
  } finally {
    await fh.close()
  }
}

export async function makeDir(p) {
  try {
    await fs.mkdir(p)
  } catch (err) {
    throw fsError(err, p)
  }
}

export async function makeFile(p) {
  try {
    const fh = await fs.open(p, 'wx', 0o666)
    await fh.close()
  } catch (err) {
    throw fsError(err, p)
  }
}

const SEARCH_SKIP = new Set(['node_modules', '.git', '.cache', '.npm', '__pycache__', '.venv'])
const ROOT_SKIP = new Set(['proc', 'sys', 'dev', 'run'])

// Breadth-first name search under a folder; never follows symlinks, bounded in time and results.
export async function search(base, query, { hidden = true, limit = 300, budgetMs = 6000 } = {}) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) throw new HttpError(400, 'empty_query', 'Scrivi cosa cercare.')
  const glob = /[*?]/.test(q)
    ? new RegExp('^' + q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$')
    : null
  const match = (name) => (glob ? glob.test(name.toLowerCase()) : name.toLowerCase().includes(q))
  const names = await idNames()
  const results = []
  const queue = [base]
  const deadline = Date.now() + budgetMs
  let scanned = 0
  let truncated = false
  for (let i = 0; i < queue.length; i++) {
    if (Date.now() > deadline || results.length >= limit) {
      truncated = true
      break
    }
    const dir = queue[i]
    let dirents
    try {
      dirents = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const d of dirents) {
      if (!hidden && d.name.startsWith('.')) continue
      scanned++
      const p = join(dir, d.name)
      if (match(d.name)) {
        try {
          results.push(await entryFor(p, names))
        } catch { /* vanished */ }
        if (results.length >= limit) break
      }
      if (d.isDirectory() && !SEARCH_SKIP.has(d.name) && !(dir === '/' && ROOT_SKIP.has(d.name))) queue.push(p)
    }
  }
  return { results, truncated, scanned }
}

export async function diskUsage(p) {
  const { code, out } = await run('du', ['-sbx', '--', p], { timeout: 60000 })
  const bytes = Number.parseInt(out, 10)
  if (!Number.isFinite(bytes)) throw new HttpError(500, 'du_failed', 'Calcolo non riuscito.')
  return { bytes, partial: code !== 0 }
}
