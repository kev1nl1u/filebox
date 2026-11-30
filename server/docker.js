import http from 'node:http'
import { HttpError } from './util.js'

// Read-mostly client for the Docker Engine API over its unix socket. Filebox
// runs as ubuntu, which is in the docker group; nothing here goes through a shell.
const SOCKET = '/var/run/docker.sock'
const LIST_MS = 4000

function call(method, path, { timeout = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: SOCKET, method, path, timeout }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = text ? JSON.parse(text) : null
        } catch { /* plain-text error body */ }
        resolve({ status: res.statusCode, json, text })
      })
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end()
  })
}

function unreachable(err) {
  if (err.code === 'EACCES') return new HttpError(503, 'docker_denied', 'Docker rifiuta l\'utente ubuntu: manca il gruppo docker.')
  if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') return new HttpError(503, 'docker_down', 'Docker non è in esecuzione.')
  return new HttpError(503, 'docker_error', `Docker non risponde (${err.message}).`)
}

let cache = { at: 0, list: null, error: null }

// Every container, running or not, keyed for the cgroup walk by full id.
export async function listContainers() {
  if (Date.now() - cache.at < LIST_MS) {
    if (cache.error) throw cache.error
    return cache.list
  }
  try {
    const res = await call('GET', '/containers/json?all=1')
    if (res.status !== 200 || !Array.isArray(res.json)) throw new Error(`HTTP ${res.status}`)
    const list = res.json.map((c) => {
      const health = /\((healthy|unhealthy|health: starting)\)/.exec(c.Status || '')?.[1]
      const exit = /^Exited \((-?\d+)\)/.exec(c.Status || '')?.[1]
      return {
        id: c.Id,
        name: (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, ''),
        image: c.Image,
        state: c.State, // running, exited, restarting, paused, created, dead
        health: health === 'health: starting' ? 'starting' : health || null,
        exitCode: exit === undefined ? null : Number(exit),
        created: c.Created * 1000,
        project: c.Labels?.['com.docker.compose.project'] || null,
        dir: c.Labels?.['com.docker.compose.project.working_dir'] || null,
        ports: [...new Set((c.Ports || []).filter((p) => p.PublicPort).map((p) => `${p.PublicPort}:${p.PrivatePort}`))],
      }
    })
    cache = { at: Date.now(), list, error: null }
    return list
  } catch (err) {
    cache = { at: Date.now(), list: null, error: err instanceof HttpError ? err : unreachable(err) }
    throw cache.error
  }
}

export async function inspectContainer(id) {
  try {
    const res = await call('GET', `/containers/${encodeURIComponent(id)}/json`)
    if (res.status === 404) throw new HttpError(404, 'no_container', 'Il container non esiste più.')
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    const s = res.json.State || {}
    return {
      startedAt: s.StartedAt && !s.StartedAt.startsWith('0001') ? Date.parse(s.StartedAt) : null,
      finishedAt: s.FinishedAt && !s.FinishedAt.startsWith('0001') ? Date.parse(s.FinishedAt) : null,
      restartCount: res.json.RestartCount ?? 0,
      restartPolicy: res.json.HostConfig?.RestartPolicy?.Name || 'no',
      oomKilled: Boolean(s.OOMKilled),
      error: s.Error || null,
    }
  } catch (err) {
    throw err instanceof HttpError ? err : unreachable(err)
  }
}

// The Google login in front of Filebox runs in this container: stopping it from
// here would lock the only way back in.
export const isLoginGate = (c) => /(^|\/)oauth2-proxy(:|$)/.test(c.image || '') || c.name === 'oauth2-proxy'

const ACTIONS = { restart: '/restart?t=10', stop: '/stop?t=10', start: '/start' }

export async function containerAction(id, action) {
  if (!ACTIONS[action]) throw new HttpError(400, 'bad_action', 'Azione sconosciuta.')
  let res
  try {
    // stop and restart wait up to 10 s for a clean exit before Docker kills.
    res = await call('POST', `/containers/${encodeURIComponent(id)}${ACTIONS[action]}`, { timeout: 40_000 })
  } catch (err) {
    throw unreachable(err)
  }
  cache.at = 0
  if (res.status === 204 || res.status === 304) return { ok: true, changed: res.status === 204 }
  if (res.status === 404) throw new HttpError(404, 'no_container', 'Il container non esiste più.')
  throw new HttpError(502, 'docker_failed', res.json?.message || `Docker ha risposto ${res.status}.`)
}
