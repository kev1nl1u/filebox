import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { HttpError } from './util.js'

const file = path.join(config.configDir, 'settings.json')

const DEFAULTS = {
  skin: 'quaderno',
  mode: 'auto',
  showHidden: true,
  foldersFirst: true,
  sort: { key: 'name', dir: 'asc' },
  editor: { wrap: true, fontSize: 13 },
  bookmarks: [config.home, path.join(config.home, 'web'), '/etc', '/var/log'],
  recent: [],
  lastPath: config.home,
}

// Shape of every accepted key: anything else in a PUT is ignored.
const RULES = {
  skin: (v) => ['quaderno', 'metro', 'standard'].includes(v),
  mode: (v) => ['auto', 'light', 'dark'].includes(v),
  showHidden: (v) => typeof v === 'boolean',
  foldersFirst: (v) => typeof v === 'boolean',
  sort: (v) => v && ['name', 'mtime', 'size', 'type'].includes(v.key) && ['asc', 'desc'].includes(v.dir),
  editor: (v) => v && typeof v.wrap === 'boolean' && Number.isInteger(v.fontSize) && v.fontSize >= 11 && v.fontSize <= 20,
  bookmarks: (v) => Array.isArray(v) && v.length <= 50 && v.every((p) => typeof p === 'string' && p.startsWith('/') && p.length < 4096),
  recent: (v) => Array.isArray(v) && v.length <= 30 && v.every((p) => typeof p === 'string' && p.startsWith('/') && p.length < 4096),
  lastPath: (v) => typeof v === 'string' && v.startsWith('/') && v.length < 4096,
}

let cache = null

export async function getSettings() {
  if (cache) return cache
  let saved = {}
  try {
    saved = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch { /* first run, or unreadable: defaults */ }
  cache = { ...DEFAULTS }
  for (const [key, ok] of Object.entries(RULES)) if (key in saved && ok(saved[key])) cache[key] = saved[key]
  return cache
}

export async function updateSettings(patch) {
  if (!patch || typeof patch !== 'object') throw new HttpError(400, 'bad_settings', 'Impostazioni non valide.')
  const next = { ...(await getSettings()) }
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in RULES)) continue
    if (!RULES[key](value)) throw new HttpError(400, 'bad_settings', `Valore non valido per "${key}".`)
    next[key] = value
  }
  await fs.mkdir(config.configDir, { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
  await fs.rename(tmp, file)
  cache = next
  return next
}
