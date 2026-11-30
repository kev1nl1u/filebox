import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { HttpError, fsError, randomId, exists, uniqueName } from './util.js'
import { startJob } from './jobs.js'

// Each trashed item gets its own slot: <slot>/meta.json and <slot>/data/<name>.
// Moving into the trash is a rename on the same disk, so it is instant and exact.
const trashDir = path.join(config.dataDir, 'trash')

const slotOf = (id) => {
  if (!/^[a-z0-9]+$/.test(id)) throw new HttpError(400, 'bad_id', 'Elemento del cestino non valido.')
  return path.join(trashDir, id)
}

export async function trashPaths(paths, by) {
  await fs.mkdir(trashDir, { recursive: true, mode: 0o700 })
  const done = []
  const failed = []
  for (const p of paths) {
    if (p === '/' || p === trashDir || p.startsWith(trashDir + '/')) {
      failed.push({ path: p, code: 'not_trashable', message: 'Non si può spostare nel cestino.' })
      continue
    }
    if (trashDir.startsWith(p + '/')) {
      failed.push({ path: p, code: 'contains_trash', message: 'Contiene il cestino stesso: va eliminato definitivamente.' })
      continue
    }
    const id = randomId()
    const slot = path.join(trashDir, id)
    const name = path.posix.basename(p)
    try {
      const lst = await fs.lstat(p)
      await fs.mkdir(path.join(slot, 'data'), { recursive: true })
      try {
        await fs.rename(p, path.join(slot, 'data', name))
      } catch (err) {
        await fs.rm(slot, { recursive: true, force: true })
        throw err
      }
      const meta = {
        id,
        name,
        originalPath: p,
        type: lst.isDirectory() ? 'dir' : lst.isSymbolicLink() ? 'link' : 'file',
        size: lst.isFile() ? lst.size : null,
        deletedAt: Date.now(),
        by,
      }
      await fs.writeFile(path.join(slot, 'meta.json'), JSON.stringify(meta))
      done.push(meta)
    } catch (err) {
      const e = fsError(err, p)
      failed.push({
        path: p,
        code: e.code,
        message: e.code === 'cross_device' ? 'Si trova su un altro disco: non può andare nel cestino.' : e.message,
      })
    }
  }
  return { done, failed }
}

export async function listTrash() {
  let ids = []
  try {
    ids = await fs.readdir(trashDir)
  } catch (err) {
    if (err.code !== 'ENOENT') throw fsError(err, trashDir)
  }
  const items = []
  for (const id of ids) {
    try {
      items.push(JSON.parse(await fs.readFile(path.join(trashDir, id, 'meta.json'), 'utf8')))
    } catch { /* half-written slot: ignored, purged by age */ }
  }
  items.sort((a, b) => b.deletedAt - a.deletedAt)
  return { items, retentionDays: config.trashDays, dir: trashDir }
}

// mode "fail" reports a taken original path; mode "rename" restores beside it.
export async function restore(ids, mode = 'fail') {
  const done = []
  const failed = []
  for (const id of ids) {
    try {
      const slot = slotOf(id)
      const meta = JSON.parse(await fs.readFile(path.join(slot, 'meta.json'), 'utf8'))
      let target = meta.originalPath
      const dir = path.posix.dirname(target)
      if (await exists(target)) {
        if (mode !== 'rename') {
          failed.push({ id, code: 'exists', path: target, message: `Al suo posto ora c'è un altro elemento: ${target}` })
          continue
        }
        target = path.posix.join(dir, await uniqueName(dir, meta.name, 'ripristinato'))
      }
      await fs.mkdir(dir, { recursive: true })
      await fs.rename(path.join(slot, 'data', meta.name), target)
      await fs.rm(slot, { recursive: true, force: true })
      done.push({ id, path: target })
    } catch (err) {
      const e = fsError(err)
      failed.push({ id, code: e.code, message: e.message })
    }
  }
  return { done, failed }
}

export function purge(ids) {
  return startJob('purge', async (progress, job) => {
    if (ids === 'all') {
      ids = await fs.readdir(trashDir).catch(() => [])
    }
    progress(0, ids.length)
    for (const [i, id] of ids.entries()) {
      try {
        await fs.rm(slotOf(id), { recursive: true, force: true })
      } catch (err) {
        job.errors.push({ id, message: fsError(err).message })
      }
      progress(i + 1)
    }
  })
}

export async function purgeExpired() {
  const limit = Date.now() - config.trashDays * 24 * 60 * 60 * 1000
  const { items } = await listTrash()
  for (const item of items) {
    if (item.deletedAt < limit) await fs.rm(slotOf(item.id), { recursive: true, force: true }).catch(() => {})
  }
}
