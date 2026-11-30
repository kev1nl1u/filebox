import fs from 'node:fs/promises'
import path from 'node:path'
import { HttpError, fsError, exists, uniqueName } from './util.js'
import { startJob } from './jobs.js'
import { trashPaths } from './trash.js'

const inside = (child, parent) => child === parent || child.startsWith(parent === '/' ? '/' : parent + '/')

// Renames and moves. A taken target is never overwritten in place: with
// overwrite it goes to the trash first, so the old version can come back.
export async function moveItems(items, { overwrite = false }, by) {
  const done = []
  const failed = []
  for (const item of items) {
    const { from } = item
    let { to } = item
    try {
      if (from === to) {
        done.push({ from, to })
        continue
      }
      if (from === '/' || inside(to, from)) throw new HttpError(400, 'into_itself', 'Una cartella non può finire dentro sé stessa.')
      if (await exists(to) && item.autoRename) {
        const dir = path.posix.dirname(to)
        to = path.posix.join(dir, await uniqueName(dir, path.posix.basename(to), 'spostato'))
      }
      if (await exists(to)) {
        if (!overwrite) throw new HttpError(409, 'exists', `Esiste già: ${to}`)
        const { failed: tf } = await trashPaths([to], by)
        if (tf.length) throw new HttpError(409, 'exists', tf[0].message)
      }
      try {
        await fs.rename(from, to)
      } catch (err) {
        if (err.code !== 'EXDEV') throw err
        await fs.cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true })
        await fs.rm(from, { recursive: true })
      }
      done.push({ from, to })
    } catch (err) {
      const e = fsError(err, from)
      failed.push({ from, to, code: e.code, message: e.message })
    }
  }
  return { done, failed }
}

export function copyItems(items, { overwrite = false }, by) {
  return startJob('copy', async (progress, job) => {
    progress(0, items.length)
    const done = []
    for (const [i, item] of items.entries()) {
      let { from, to } = item
      try {
        if (from === to && !item.autoRename) throw new HttpError(400, 'same_path', 'Origine e destinazione coincidono.')
        if (await exists(to)) {
          const dir = path.posix.dirname(to)
          if (item.autoRename) {
            to = path.posix.join(dir, await uniqueName(dir, path.posix.basename(to)))
          } else if (overwrite) {
            const { failed } = await trashPaths([to], by)
            if (failed.length) throw new HttpError(409, 'exists', failed[0].message)
          } else {
            throw new HttpError(409, 'exists', `Esiste già: ${to}`)
          }
        }
        if (inside(to, from)) throw new HttpError(400, 'into_itself', 'Una cartella non può essere copiata dentro sé stessa.')
        await fs.cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true })
        done.push({ from, to })
      } catch (err) {
        job.errors.push({ path: from, message: fsError(err, from).message })
      }
      progress(i + 1)
    }
    return { done }
  })
}

export function deleteItems(paths) {
  return startJob('delete', async (progress, job) => {
    progress(0, paths.length)
    for (const [i, p] of paths.entries()) {
      try {
        if (p === '/') throw new HttpError(400, 'root', 'La radice non si elimina.')
        await fs.rm(p, { recursive: true })
      } catch (err) {
        job.errors.push({ path: p, message: fsError(err, p).message })
      }
      progress(i + 1)
    }
  })
}
