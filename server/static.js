import fs from 'node:fs'
import path from 'node:path'
import { config } from './config.js'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

// The built app is small: index it once at startup, serve from memory.
const files = new Map()

function walk(dir, prefix) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, d.name)
    const url = prefix + '/' + d.name
    if (d.isDirectory()) walk(abs, url)
    else files.set(url, { body: fs.readFileSync(abs), type: TYPES[path.extname(d.name)] || 'application/octet-stream' })
  }
}

export function loadStatic() {
  files.clear()
  if (fs.existsSync(config.publicDir)) walk(config.publicDir, '')
  if (!files.has('/index.html')) console.warn(`no build found in ${config.publicDir}: run npm run build`)
}

export const isPublicPath = (p) => p === '/manifest.webmanifest' || p.startsWith('/icons/')

// Client-side routes that all answer with the app shell.
const APP_ROUTES = /^\/(?:$|b(?:\/|$)|e\/|trash$|settings$|search$|server(?:\/[a-z]+)?$)/

export function serveStatic(req, res, pathname) {
  let file = files.get(pathname)
  let cache = pathname.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache'
  if (!file && APP_ROUTES.test(pathname)) {
    file = files.get('/index.html')
    cache = 'no-cache'
  }
  if (!file) return false
  const headers = {
    'Content-Type': file.type,
    'Content-Length': file.body.length,
    'Cache-Control': cache,
  }
  if (file.type.startsWith('text/html')) headers['Content-Security-Policy'] = APP_CSP
  res.writeHead(200, headers)
  res.end(req.method === 'HEAD' ? undefined : file.body)
  return true
}
