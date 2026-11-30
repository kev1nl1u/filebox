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
  logoutUrl: 'https://auth.lkev.in/oauth2/sign_out?rd=' + encodeURIComponent('https://files.lkev.in/'),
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
