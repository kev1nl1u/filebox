const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic']
const one = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const int = new Intl.NumberFormat('it-IT')
const long = new Intl.DateTimeFormat('it-IT', { dateStyle: 'long', timeStyle: 'medium' })

export function size(bytes) {
  if (bytes === null || bytes === undefined) return ''
  if (bytes < 1024) return `${bytes} B`
  const units = ['kB', 'MB', 'GB', 'TB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? int.format(Math.round(v)) : one.format(v)} ${units[i]}`
}

const pad = (n) => String(n).padStart(2, '0')

export function date(ms) {
  const d = new Date(ms)
  const now = new Date()
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (d.toDateString() === now.toDateString()) return `oggi ${hm}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return `ieri ${hm}`
  if (d.getFullYear() === now.getFullYear()) return `${d.getDate()} ${MONTHS[d.getMonth()]} ${hm}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

export const dateLong = (ms) => long.format(new Date(ms))
export const clock = (ms) => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const clockS = (ms) => `${clock(ms)}:${pad(new Date(ms).getSeconds())}`

// "4,3%" below ten, "47%" above: the decimal only where it still says something.
export function pct(n) {
  if (n === null || n === undefined) return ''
  const r = Math.round(n * 10) / 10
  return `${r > 0 && r < 10 ? one.format(r) : int.format(Math.round(n))}%`
}
export const rate = (bytes) => `${size(Math.round(bytes))}/s`
// For scale labels: "512 kB", "1 MB", not "512,0 kB".
export const sizeShort = (bytes) => size(bytes).replace(/,0 /, ' ')

// How long something has been going: "6 ore", "70 giorni", "2 mesi".
export function duration(ms) {
  const m = Math.floor(ms / 60_000)
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
  if (m < 1) return 'meno di un minuto'
  if (m < 60) return plural(m, 'minuto', 'minuti')
  const h = Math.floor(m / 60)
  if (h < 48) return plural(h, 'ora', 'ore')
  const d = Math.floor(h / 24)
  if (d < 60) return plural(d, 'giorno', 'giorni')
  const mo = Math.floor(d / 30.4)
  if (mo < 24) return plural(mo, 'mese', 'mesi')
  return plural(Math.floor(d / 365), 'anno', 'anni')
}
export const number = (n) => int.format(n)
export const count = (n) => (n === 1 ? '1 elemento' : `${int.format(n)} elementi`)

export function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 60) return 'adesso'
  const m = Math.round(s / 60)
  if (m < 60) return m === 1 ? '1 minuto fa' : `${m} minuti fa`
  const h = Math.round(m / 60)
  if (h < 24) return h === 1 ? '1 ora fa' : `${h} ore fa`
  const d = Math.round(h / 24)
  return d === 1 ? 'ieri' : `${d} giorni fa`
}

export const basename = (p) => (p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1))
export const dirname = (p) => {
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}
export const join = (dir, name) => (dir === '/' ? `/${name}` : `${dir}/${name}`)
export const tildify = (p, home) => (p === home ? '~' : home && p.startsWith(home + '/') ? '~' + p.slice(home.length) : p)
export const inside = (p, dir) => p === dir || p.startsWith(dir === '/' ? '/' : dir + '/')

// Resolves a link written inside a file (relative to its folder, or absolute)
// to a path on the server; query and fragment are dropped.
export function resolveRef(dir, href) {
  let ref = href.replace(/[?#].*$/, '')
  try {
    ref = decodeURIComponent(ref)
  } catch { /* keep it as written */ }
  if (!ref) return null
  const parts = ref.startsWith('/') ? [] : dir.split('/').filter(Boolean)
  for (const seg of ref.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return '/' + parts.join('/')
}

// A reference to a file on this server, not a URL with a scheme or host.
export const isLocalRef = (ref) => Boolean(ref) && !/^[a-z][a-z0-9+.-]*:/i.test(ref) && !ref.startsWith('//')
