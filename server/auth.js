import fs from 'node:fs'
import crypto from 'node:crypto'
import { config } from './config.js'
import { HttpError } from './util.js'

// Login happens in oauth2-proxy (Google). Caddy strips any client-sent identity
// headers, asks oauth2-proxy, and copies the verified email into the request.
// Here we only check that email against the same allowlist file, re-read when
// it changes, so a removed address loses access without restarting anything.
let allow = { mtimeMs: -1, emails: new Set() }

function allowlist() {
  try {
    const st = fs.statSync(config.emailsFile)
    if (st.mtimeMs !== allow.mtimeMs) {
      const emails = fs.readFileSync(config.emailsFile, 'utf8')
        .split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#'))
      allow = { mtimeMs: st.mtimeMs, emails: new Set(emails) }
    }
  } catch (err) {
    console.error(`allowlist unreadable (${config.emailsFile}): ${err.message}`)
    allow = { mtimeMs: -1, emails: new Set() }
  }
  return allow.emails
}

// Cloudflare Access: the tunnel forwards a JWT signed by the team's keys. Verify
// signature, audience, issuer and expiry; never trust the plain email header.
let cfKeys = { at: 0, keys: new Map() }

async function cfKey(kid) {
  const fresh = Date.now() - cfKeys.at < 60 * 60 * 1000
  if (!fresh || !cfKeys.keys.has(kid)) {
    if (Date.now() - cfKeys.at > 10_000 || !fresh) {
      const r = await fetch(`https://${config.cfTeamDomain}/cdn-cgi/access/certs`)
      if (!r.ok) throw new Error(`certs HTTP ${r.status}`)
      const { keys } = await r.json()
      const map = new Map()
      for (const jwk of keys || []) map.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }))
      cfKeys = { at: Date.now(), keys: map }
    }
  }
  return cfKeys.keys.get(kid)
}

async function cfAccessEmail(req) {
  if (!config.cfTeamDomain || !config.cfAud) {
    throw new HttpError(500, 'auth_config', 'FILEBOX_CF_TEAM_DOMAIN e FILEBOX_CF_AUD non sono impostati.')
  }
  const token = String(req.headers['cf-access-jwt-assertion'] || '')
  const parts = token.split('.')
  if (parts.length !== 3) return ''
  let header, payload
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url'))
    payload = JSON.parse(Buffer.from(parts[1], 'base64url'))
  } catch { return '' }
  if (header.alg !== 'RS256') return ''
  let key
  try { key = await cfKey(header.kid) } catch (err) {
    console.error('cf access certs:', err.message)
    throw new HttpError(503, 'auth_unavailable', 'Impossibile verificare il login Cloudflare.')
  }
  if (!key) return ''
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]),
    key, Buffer.from(parts[2], 'base64url'))
  if (!ok) return ''
  const now = Date.now() / 1000
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  if (!aud.includes(config.cfAud)) return ''
  if (payload.iss !== `https://${config.cfTeamDomain}`) return ''
  if (typeof payload.exp !== 'number' || payload.exp < now - 30) return ''
  if (typeof payload.nbf === 'number' && payload.nbf > now + 30) return ''
  return String(payload.email || '')
}

// Remote oauth2-proxy: forward only its session cookie(s) to /oauth2/auth, which
// answers 202 + X-Auth-Request-Email for a valid session. Short cache per cookie.
const remoteCache = new Map()

async function remoteOauth2Email(req) {
  const cookie = String(req.headers.cookie || '').split(/;\s*/)
    .filter((c) => /^_oauth2_proxy(_\d+)?=/.test(c)).join('; ')
  if (!cookie) return ''
  const key = crypto.createHash('sha256').update(cookie).digest('hex')
  const hit = remoteCache.get(key)
  if (hit && hit.until > Date.now()) return hit.email
  let r
  try {
    r = await fetch(config.oauth2Url + '/oauth2/auth', { headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(5000) })
  } catch (err) {
    console.error('oauth2 auth:', err.message)
    throw new HttpError(503, 'auth_unavailable', 'Impossibile verificare il login (auth.lkev.in non risponde).')
  }
  const email = r.status === 202 ? String(r.headers.get('x-auth-request-email') || '') : ''
  if (r.status >= 500) throw new HttpError(503, 'auth_unavailable', 'Impossibile verificare il login.')
  if (remoteCache.size > 1000) remoteCache.clear()
  remoteCache.set(key, { email, until: Date.now() + (email ? 30_000 : 5_000) })
  return email
}

export function loginUrl(req) {
  if (config.auth !== 'oauth2-remote') return null
  return config.oauth2Url + '/oauth2/start?rd=' + encodeURIComponent(config.publicOrigin + req.url)
}

export async function identify(req) {
  const raw = config.auth === 'cf-access' ? await cfAccessEmail(req)
    : config.auth === 'oauth2-remote' ? await remoteOauth2Email(req)
    : req.headers['x-auth-request-email']
  const email = String(raw || '').trim().toLowerCase()
  if (!email) throw new HttpError(401, 'no_identity', 'Accesso non verificato: manca il login Google.')
  if (!allowlist().has(email)) throw new HttpError(403, 'not_allowed', `${email} non è autorizzato.`)
  return { email }
}

// The oauth2-proxy cookie lives on .lkev.in, so every sibling subdomain is
// "same-site" and would send it along. Only this exact origin may use the API.
export function checkApiRequest(req) {
  const site = req.headers['sec-fetch-site']
  const reading = req.method === 'GET' || req.method === 'HEAD'
  if (site && site !== 'same-origin' && !(reading && site === 'none')) {
    throw new HttpError(403, 'cross_site', 'Richiesta da un altro sito rifiutata.')
  }
  if (reading) return
  const origin = req.headers.origin
  if (origin && origin !== config.publicOrigin) {
    throw new HttpError(403, 'bad_origin', 'Origine della richiesta non valida.')
  }
  if (req.headers['x-filebox'] !== '1') {
    throw new HttpError(403, 'csrf', 'Richiesta senza intestazione dell\'app rifiutata.')
  }
}

export function clientIp(req) {
  return String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .split(',')[0].trim()
}
