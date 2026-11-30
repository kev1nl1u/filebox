import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'

const file = path.join(config.stateDir, 'audit.log')
const MAX_BYTES = 5 * 1024 * 1024
const KEEP = 3

// One JSON line per change made through the app: who, from where, what.
export async function audit(entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'
  try {
    await fs.mkdir(config.stateDir, { recursive: true })
    const st = await fs.stat(file).catch(() => null)
    if (st && st.size > MAX_BYTES) {
      for (let i = KEEP - 1; i >= 1; i--) await fs.rename(`${file}.${i}`, `${file}.${i + 1}`).catch(() => {})
      await fs.rename(file, `${file}.1`)
    }
    await fs.appendFile(file, line, { mode: 0o600 })
  } catch (err) {
    console.error('audit write failed:', err.message)
  }
}
