import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { config } from './config.js'
import { HttpError, sendJson, readJson, userPath, validName, assertRealInsideRoot } from './util.js'
import { identify, checkApiRequest, clientIp, loginUrl } from './auth.js'
import * as fsops from './fsops.js'
import { moveItems, copyItems, deleteItems } from './ops.js'
import { trashPaths, listTrash, restore, purge, purgeExpired } from './trash.js'
import { initUpload, uploadStatus, putChunk, finishUpload, abortUpload, cleanupUploads } from './uploads.js'
import { sendRaw, sendArchive } from './stream.js'
import { getJob } from './jobs.js'
import { getSettings, updateSettings } from './settings.js'
import { audit } from './audit.js'
import { loadStatic, serveStatic, isPublicPath } from './static.js'
import { startSampler, snapshot, groupDetails, procDetails, signalProcess } from './sys.js'
import { listContainers, containerAction, isLoginGate } from './docker.js'

const VERSION = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')).version

const num = (v) => (v === null || v === '' ? undefined : Number(v))
const pathParam = (q, name = 'path') => userPath(q.get(name))
const pathList = (list) => {
  if (!Array.isArray(list) || !list.length || list.length > 1000) throw new HttpError(400, 'bad_paths', 'Elenco di percorsi non valido.')
  return list.map(userPath)
}
const pairList = (items) => {
  if (!Array.isArray(items) || !items.length || items.length > 1000) throw new HttpError(400, 'bad_items', 'Elenco non valido.')
  return items.map((it) => {
    const to = userPath(it?.to)
    validName(path.posix.basename(to))
    return { from: userPath(it?.from), to, autoRename: it?.autoRename === true }
  })
}

// Each handler gets { req, res, q, user, ip, params } and returns JSON, or
// writes the response itself (streams) and returns undefined.
const routes = [
  ['GET', '/api/me', async ({ user }) => ({
    email: user.email,
    user: os.userInfo().username,
    home: config.home,
    root: config.root,
    version: VERSION,
    logoutUrl: config.logoutUrl,
    limits: { maxEditBytes: config.maxEditBytes, chunkBytes: config.chunkBytes },
    trashDays: config.trashDays,
  })],
  ['GET', '/api/list', ({ q }) => fsops.list(pathParam(q))],
  ['GET', '/api/stat', ({ q }) => fsops.stat(pathParam(q))],
  ['GET', '/api/open', async ({ q }) => {
    const p = pathParam(q)
    await assertRealInsideRoot(p)
    return fsops.open(p, q.get('as'))
  }],
  ['GET', '/api/range', ({ q }) => fsops.readRange(pathParam(q), {
    start: num(q.get('start')), end: num(q.get('end')), align: q.get('align') === '1',
  })],
  ['GET', '/api/raw', async ({ req, res, q }) => {
    const p = pathParam(q)
    await assertRealInsideRoot(p)
    await sendRaw(req, res, p, { download: q.get('download') === '1' })
  }],
  ['GET', '/api/archive', async ({ req, res, q }) => {
    await sendArchive(req, res, pathParam(q, 'dir'), q.getAll('name'), q.get('format') === 'tgz' ? 'tgz' : 'zip')
  }],
  ['GET', '/api/search', ({ q }) => fsops.search(pathParam(q), q.get('q'), { hidden: q.get('hidden') !== '0' })],
  ['GET', '/api/du', ({ q }) => fsops.diskUsage(pathParam(q))],
  ['GET', '/api/describe', async ({ q }) => ({ description: await fsops.describe(pathParam(q)) })],

  ['POST', '/api/write', async ({ req, user, ip }) => {
    const b = await readJson(req, 24 * 1024 * 1024)
    const p = userPath(b.path)
    if (b.create) validName(path.posix.basename(p))
    const out = await fsops.writeText(p, b)
    await audit({ who: user.email, ip, op: b.create ? 'create' : 'write', path: p, bytes: out.size, force: Boolean(b.force) })
    return out
  }],
  ['POST', '/api/mkdir', async ({ req, user, ip }) => {
    const p = userPath((await readJson(req)).path)
    validName(path.posix.basename(p))
    await fsops.makeDir(p)
    await audit({ who: user.email, ip, op: 'mkdir', path: p })
    return fsops.stat(p)
  }],
  ['POST', '/api/touch', async ({ req, user, ip }) => {
    const p = userPath((await readJson(req)).path)
    validName(path.posix.basename(p))
    await fsops.makeFile(p)
    await audit({ who: user.email, ip, op: 'touch', path: p })
    return fsops.stat(p)
  }],
  ['POST', '/api/move', async ({ req, user, ip }) => {
    const b = await readJson(req)
    const out = await moveItems(pairList(b.items), { overwrite: b.overwrite === true }, user.email)
    await audit({ who: user.email, ip, op: 'move', items: out.done, failed: out.failed.length })
    return out
  }],
  ['POST', '/api/copy', async ({ req, user, ip }) => {
    const b = await readJson(req)
    const items = pairList(b.items)
    await audit({ who: user.email, ip, op: 'copy', items })
    return copyItems(items, { overwrite: b.overwrite === true }, user.email)
  }],
  ['POST', '/api/delete', async ({ req, user, ip }) => {
    const paths = pathList((await readJson(req)).paths)
    await audit({ who: user.email, ip, op: 'delete', paths })
    return deleteItems(paths)
  }],
  ['GET', '/api/trash', () => listTrash()],
  ['POST', '/api/trash', async ({ req, user, ip }) => {
    const paths = pathList((await readJson(req)).paths)
    const out = await trashPaths(paths, user.email)
    await audit({ who: user.email, ip, op: 'trash', paths: out.done.map((d) => d.originalPath), failed: out.failed.length })
    return out
  }],
  ['POST', '/api/trash/restore', async ({ req, user, ip }) => {
    const b = await readJson(req)
    if (!Array.isArray(b.ids) || !b.ids.length) throw new HttpError(400, 'bad_ids', 'Niente da ripristinare.')
    const out = await restore(b.ids, b.mode === 'rename' ? 'rename' : 'fail')
    await audit({ who: user.email, ip, op: 'restore', items: out.done })
    return out
  }],
  ['POST', '/api/trash/purge', async ({ req, user, ip }) => {
    const b = await readJson(req)
    const ids = b.all === true ? 'all' : b.ids
    if (ids !== 'all' && (!Array.isArray(ids) || !ids.length)) throw new HttpError(400, 'bad_ids', 'Niente da eliminare.')
    await audit({ who: user.email, ip, op: 'purge', ids })
    return purge(ids)
  }],

  ['POST', '/api/upload', async ({ req }) => {
    const b = await readJson(req)
    return initUpload({ dir: userPath(b.dir), name: b.name, relPath: b.relPath, size: b.size, mtime: b.mtime })
  }],
  ['GET', /^\/api\/upload\/([a-z0-9]+)$/, ({ params }) => uploadStatus(params[0])],
  ['PUT', /^\/api\/upload\/([a-z0-9]+)$/, ({ req, q, params }) => putChunk(params[0], num(q.get('offset')), req)],
  ['POST', /^\/api\/upload\/([a-z0-9]+)\/finish$/, async ({ req, params, user, ip }) => {
    const b = await readJson(req)
    const out = await finishUpload(params[0], ['replace', 'rename'].includes(b.conflict) ? b.conflict : 'fail', user.email)
    await audit({ who: user.email, ip, op: 'upload', path: out.path })
    return out
  }],
  ['DELETE', /^\/api\/upload\/([a-z0-9]+)$/, async ({ params }) => {
    await abortUpload(params[0])
    return { ok: true }
  }],
  ['GET', /^\/api\/jobs\/([a-z0-9]+)$/, ({ params }) => {
    const job = getJob(params[0])
    if (!job) throw new HttpError(404, 'job_gone', 'Operazione non trovata.')
    return job
  }],
  ['GET', '/api/settings', () => getSettings()],
  ['PUT', '/api/settings', async ({ req }) => updateSettings(await readJson(req))],

  ['GET', '/api/sys', ({ q }) => snapshot({
    since: num(q.get('since')), history: q.get('history') === '1',
    withGroups: q.get('groups') === '1', withProcs: q.get('procs') === '1',
  })],
  ['GET', '/api/sys/group', ({ q }) => groupDetails(q.get('id'))],
  ['GET', '/api/sys/proc', ({ q }) => procDetails(num(q.get('pid')), num(q.get('start')))],
  ['POST', '/api/sys/signal', async ({ req, user, ip }) => {
    const b = await readJson(req)
    const out = await signalProcess(b.pid, b.start, b.signal)
    await audit({ who: user.email, ip, op: 'signal', signal: b.signal, pid: b.pid, name: out.name })
    return out
  }],
  ['POST', '/api/sys/container', async ({ req, user, ip }) => {
    const b = await readJson(req)
    const c = (await listContainers()).find((x) => x.id === b.id)
    if (!c) throw new HttpError(404, 'no_container', 'Il container non esiste più.')
    if (b.action === 'stop' && isLoginGate(c)) {
      throw new HttpError(409, 'login_gate', `Da ${c.name} passa il login di Filebox: fermarlo chiuderebbe fuori anche te. Si può solo riavviare, oppure fermarlo da SSH.`)
    }
    await audit({ who: user.email, ip, op: `container-${b.action}`, container: c.name })
    return { ...(await containerAction(c.id, b.action)), name: c.name }
  }],
]

function match(method, pathname) {
  for (const [m, pattern, fn] of routes) {
    if (m !== method && !(method === 'HEAD' && m === 'GET')) continue
    if (typeof pattern === 'string') {
      if (pattern === pathname) return { fn, params: [] }
    } else {
      const found = pattern.exec(pathname)
      if (found) return { fn, params: found.slice(1) }
    }
  }
  return null
}

function baseHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
}

function sendError(res, err, api) {
  if (!(err instanceof HttpError)) {
    console.error(err)
    err = new HttpError(500, 'internal', 'Errore interno del server.')
  }
  if (res.headersSent) return res.destroy()
  if (api) return sendJson(res, err.status, { error: { code: err.code, message: err.message, details: err.details } })
  res.writeHead(err.status, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end(err.message + '\n')
}

async function handle(req, res) {
  baseHeaders(res)
  let pathname
  try {
    pathname = new URL(req.url, 'http://local').pathname
  } catch {
    return sendError(res, new HttpError(400, 'bad_url', 'Indirizzo non valido.'), false)
  }
  const isApi = pathname.startsWith('/api/')
  try {
    // Manifest and icons stay reachable without a session, or the PWA cannot be installed.
    if (!isApi && isPublicPath(pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!serveStatic(req, res, pathname)) throw new HttpError(404, 'not_found', 'Non trovato.')
      return
    }
    const user = await identify(req)
    if (!isApi) {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || !serveStatic(req, res, pathname)) {
        throw new HttpError(404, 'not_found', 'Non trovato.')
      }
      return
    }
    res.setHeader('Cache-Control', 'no-store')
    checkApiRequest(req)
    const found = match(req.method, pathname)
    if (!found) throw new HttpError(404, 'no_route', 'Operazione sconosciuta.')
    const url = new URL(req.url, 'http://local')
    const out = await found.fn({ req, res, q: url.searchParams, params: found.params, user, ip: clientIp(req) })
    if (out !== undefined && !res.headersSent) sendJson(res, 200, out)
  } catch (err) {
    const login = err instanceof HttpError && err.code === 'no_identity' && !isApi
      && (req.method === 'GET' || req.method === 'HEAD') && loginUrl(req)
    if (login && !res.headersSent) {
      res.writeHead(302, { Location: login, 'Cache-Control': 'no-store' })
      return res.end()
    }
    sendError(res, err, isApi)
  }
}

loadStatic()
const server = http.createServer(handle)
server.requestTimeout = 0 // a chunk over a slow mobile uplink can take minutes
server.headersTimeout = 60_000
server.keepAliveTimeout = 65_000

if (process.env.LISTEN_FDS === '1' && Number(process.env.LISTEN_PID) === process.pid) {
  server.listen({ fd: 3 }, () => console.log(`filebox ${VERSION} on the socket from systemd`))
} else if (config.listen) {
  const [host, port] = config.listen.split(':')
  server.listen(Number(port), host, () => console.log(`filebox ${VERSION} on http://${config.listen}`))
} else {
  console.error('No socket from systemd and FILEBOX_LISTEN is not set.')
  process.exit(1)
}

// The last hour of CPU, RAM, network and disk is there even before anyone looks.
startSampler()
purgeExpired().catch((err) => console.error('trash purge:', err.message))
setInterval(() => purgeExpired().catch(() => {}), 6 * 60 * 60 * 1000).unref()
setInterval(() => cleanupUploads().catch(() => {}), 60 * 60 * 1000).unref()

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
