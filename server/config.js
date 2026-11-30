import os from 'node:os'
import path from 'node:path'

const env = process.env
const home = os.homedir()

export const config = {
  // Production listens on the socket handed over by filebox.socket (systemd);
  // FILEBOX_LISTEN=host:port is for local tests only.
  listen: env.FILEBOX_LISTEN || null,
  // The browser-facing origin; requests that change something must come from it.
  publicOrigin: env.FILEBOX_ORIGIN || 'https://files.lkev.in',
  // Same allowlist oauth2-proxy uses, so there is one place to add or remove people.
  emailsFile: env.FILEBOX_EMAILS_FILE || path.join(home, 'music-stack/oauth2-proxy/authenticated-emails.txt'),
  // 'oauth2-proxy' (identity headers set by Caddy forward_auth), 'oauth2-remote'
  // (no proxy in front: Filebox itself asks a remote oauth2-proxy, e.g. auth.lkev.in,
  // forwarding the browser's .lkev.in SSO cookie) or 'cf-access' (Cloudflare Access JWT).
  auth: env.FILEBOX_AUTH || 'oauth2-proxy',
  oauth2Url: (env.FILEBOX_OAUTH2_URL || 'https://auth.lkev.in').replace(/\/$/, ''),
  cfTeamDomain: env.FILEBOX_CF_TEAM_DOMAIN || '', // e.g. myteam.cloudflareaccess.com
  cfAud: env.FILEBOX_CF_AUD || '', // Application Audience (AUD) tag of the Access app
  logoutUrl: env.FILEBOX_LOGOUT_URL || ((env.FILEBOX_AUTH === 'cf-access')
    ? '/cdn-cgi/access/logout'
    : (env.FILEBOX_OAUTH2_URL || 'https://auth.lkev.in').replace(/\/$/, '') + '/oauth2/sign_out?rd='
      + encodeURIComponent((env.FILEBOX_ORIGIN || 'https://files.lkev.in') + '/')),
  root: path.resolve(env.FILEBOX_ROOT || '/'),
  home,
  dataDir: env.FILEBOX_DATA || path.join(home, '.local/share/filebox'),
  configDir: env.FILEBOX_CONFIG || path.join(home, '.config/filebox'),
  stateDir: env.FILEBOX_STATE || path.join(home, '.local/state/filebox'),
  publicDir: path.resolve(import.meta.dirname, '../public'),
  // Bigger text files open in the tail view instead of the editor.
  maxEditBytes: 5 * 1024 * 1024,
  // Cloudflare refuses request bodies over 100 MB, so uploads travel in chunks.
  chunkBytes: 8 * 1024 * 1024,
  maxRangeBytes: 1024 * 1024,
  trashDays: 30,
}
