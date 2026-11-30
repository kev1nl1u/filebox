import fs from 'node:fs'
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

export function identify(req) {
  const email = String(req.headers['x-auth-request-email'] || '').trim().toLowerCase()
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
