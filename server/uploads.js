import fs from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { config } from './config.js'
import { HttpError, fsError, randomId, validName, exists, uniqueName, can } from './util.js'
import { trashPaths } from './trash.js'

// Chunked, resumable uploads. Chunks append to a staging file on the same disk
// as most of the tree, then one rename puts the finished file in place.
const stageDir = path.join(config.dataDir, 'uploads')
const uploads = new Map()
const STALE_MS = 24 * 60 * 60 * 1000

export async function initUpload({ dir, name, relPath, size, mtime }) {
  validName(name)
  if (!Number.isSafeInteger(size) || size < 0) throw new HttpError(400, 'bad_size', 'Dimensione non valida.')
  let st
  try {
    st = await fs.stat(dir)
  } catch (err) {
    throw fsError(err, dir)
  }
  if (!st.isDirectory()) throw new HttpError(400, 'not_dir', 'La destinazione non è una cartella.')
  if (!can(st, 2) || !can(st, 1)) throw new HttpError(403, 'permission', `L'utente ubuntu non può scrivere in ${dir}.`)

  // Folder uploads carry a relative path ("foto/2024/a.jpg"), every part checked.
  const parts = relPath ? String(relPath).split('/').filter(Boolean) : [name]
  parts.forEach(validName)
  if (parts[parts.length - 1] !== name) throw new HttpError(400, 'bad_path', 'Percorso relativo non valido.')
  const target = path.posix.join(dir, ...parts)

  await fs.mkdir(stageDir, { recursive: true, mode: 0o700 })
  const id = randomId()
  const part = path.join(stageDir, id + '.part')
  await (await fs.open(part, 'wx', 0o666)).close()
  uploads.set(id, { id, target, part, size, received: 0, mtime: Number.isFinite(mtime) ? mtime : null, busy: false, at: Date.now() })
  return { id, chunkBytes: config.chunkBytes }
}

function get(id) {
  const up = uploads.get(id)
  if (!up) throw new HttpError(404, 'upload_gone', 'Caricamento scaduto o annullato: ricomincia.')
  up.at = Date.now()
  return up
}

export function uploadStatus(id) {
  const up = get(id)
  return { id, received: up.received, size: up.size }
}

export async function putChunk(id, offset, req) {
  const up = get(id)
  if (up.busy) throw new HttpError(409, 'busy', 'Un altro pezzo di questo file è in arrivo.')
  if (offset !== up.received) throw new HttpError(409, 'offset', 'Pezzo fuori sequenza.', { received: up.received })
  const room = Math.min(config.chunkBytes, up.size - up.received)
  up.busy = true
  let got = 0
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      got += chunk.length
      if (got > room) cb(new HttpError(413, 'chunk_too_large', 'Pezzo più grande del previsto.'))
      else cb(null, chunk)
    },
  })
  try {
    await pipeline(req, counter, createWriteStream(up.part, { flags: 'r+', start: offset }))
    up.received += got
    return { received: up.received, size: up.size }
  } catch (err) {
    // Drop whatever partial bytes landed so the client can resend this chunk from `received`.
    await fs.truncate(up.part, up.received).catch(() => {})
    throw fsError(err)
  } finally {
    up.busy = false
  }
}

// conflict: "fail" | "replace" (old file to the trash) | "rename" (keep both)
export async function finishUpload(id, conflict = 'fail', by) {
  const up = get(id)
  if (up.received !== up.size) throw new HttpError(409, 'incomplete', 'Il file non è arrivato per intero.', { received: up.received })
  let target = up.target
  const dir = path.posix.dirname(target)
  try {
    await fs.mkdir(dir, { recursive: true })
    if (await exists(target)) {
      if (conflict === 'rename') {
        target = path.posix.join(dir, await uniqueName(dir, path.posix.basename(target), '(caricato)'))
      } else if (conflict === 'replace') {
        const { failed } = await trashPaths([target], by)
        if (failed.length) throw new HttpError(409, 'exists', failed[0].message)
      } else {
        throw new HttpError(409, 'exists', `Esiste già: ${path.posix.basename(target)}`, { path: target })
      }
    }
    try {
      await fs.rename(up.part, target)
    } catch (err) {
      if (err.code !== 'EXDEV') throw err
      await fs.copyFile(up.part, target)
      await fs.rm(up.part, { force: true })
    }
    if (up.mtime) await fs.utimes(target, new Date(), new Date(up.mtime)).catch(() => {})
  } catch (err) {
    throw fsError(err, target)
  }
  uploads.delete(id)
  return { path: target }
}

export async function abortUpload(id) {
  const up = uploads.get(id)
  uploads.delete(id)
  if (up) await fs.rm(up.part, { force: true })
}

export async function cleanupUploads() {
  const now = Date.now()
  for (const [id, up] of uploads) if (!up.busy && now - up.at > STALE_MS) await abortUpload(id)
  // Leftovers from before a restart.
  const files = await fs.readdir(stageDir).catch(() => [])
  for (const f of files) {
    const p = path.join(stageDir, f)
    const st = await fs.stat(p).catch(() => null)
    const known = [...uploads.values()].some((u) => u.part === p)
    if (st && !known && now - st.mtimeMs > STALE_MS) await fs.rm(p, { force: true })
  }
}
