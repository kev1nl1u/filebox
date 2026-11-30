import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { HttpError, fsError, validName, exists } from './util.js'
import { extOf } from './fsops.js'

const INLINE = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  wav: 'audio/wav', flac: 'audio/flac', weba: 'audio/webm',
  pdf: 'application/pdf',
}

// Files from the server are untrusted documents: when opened directly they run
// sandboxed with no scripts, on an opaque origin. PDFs are the exception, since
// the browser's own viewer refuses to run inside a sandbox.
const SANDBOX = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"

export function disposition(kind, name) {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

export async function sendRaw(req, res, p, { download }) {
  let st
  try {
    st = await fs.stat(p)
  } catch (err) {
    throw fsError(err, p)
  }
  if (!st.isFile()) throw new HttpError(400, 'not_file', 'Non è un file normale.')
  const name = path.posix.basename(p)
  const ext = extOf(name)
  const inline = !download && INLINE[ext]
  const headers = {
    'Content-Type': inline || 'application/octet-stream',
    'Content-Disposition': disposition(inline ? 'inline' : 'attachment', name),
    'Accept-Ranges': 'bytes',
    'Last-Modified': st.mtime.toUTCString(),
    'Content-Security-Policy': ext === 'pdf' ? "frame-ancestors 'self'" : SANDBOX,
    'X-Frame-Options': ext === 'pdf' ? 'SAMEORIGIN' : 'DENY',
  }

  let start = 0
  let end = st.size - 1
  let status = 200
  const range = req.headers.range
  if (range && st.size > 0) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!m || (!m[1] && !m[2])) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` })
      return res.end()
    }
    if (m[1]) {
      start = Number(m[1])
      if (m[2]) end = Math.min(Number(m[2]), st.size - 1)
    } else {
      start = Math.max(0, st.size - Number(m[2]))
    }
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` })
      return res.end()
    }
    status = 206
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`
  }
  headers['Content-Length'] = st.size === 0 ? 0 : end - start + 1
  res.writeHead(status, headers)
  if (req.method === 'HEAD' || st.size === 0) return res.end()
  await pipeline(createReadStream(p, { start, end }), res).catch(() => {})
}

// Folders (or several items) stream out as one archive built by zip or tar.
export async function sendArchive(req, res, dir, names, format) {
  if (!names.length) throw new HttpError(400, 'nothing', 'Niente da scaricare.')
  names.forEach(validName)
  for (const n of names) if (!(await exists(path.posix.join(dir, n)))) throw new HttpError(404, 'not_found', `Non esiste: ${n}`)
  const tgz = format === 'tgz'
  const base = names.length === 1 ? names[0] : (path.posix.basename(dir) || 'radice')
  const args = tgz
    ? ['-czf', '-', ...names.map((n) => './' + n)]
    : ['-q', '-r', '-y', '-', ...names.map((n) => './' + n)]
  const child = spawn(tgz ? 'tar' : 'zip', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (d) => {
    if (stderr.length < 4000) stderr += d
  })
  res.writeHead(200, {
    'Content-Type': tgz ? 'application/gzip' : 'application/zip',
    'Content-Disposition': disposition('attachment', `${base}.${tgz ? 'tar.gz' : 'zip'}`),
  })
  res.on('close', () => {
    if (child.exitCode === null) child.kill('SIGTERM')
  })
  child.on('close', (code) => {
    if (code) console.warn(`archive (${tgz ? 'tar' : 'zip'}) exit ${code} in ${dir}: ${stderr.trim().slice(0, 400)}`)
  })
  await pipeline(child.stdout, res).catch(() => {})
}
