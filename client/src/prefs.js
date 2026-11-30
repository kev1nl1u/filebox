import { api } from './api.js'
import { state, emit } from './state.js'
import { debounce } from './dom.js'
import { toastError } from './toast.js'

// Settings live on the server so phone and desktop agree; writes are batched.
let pending = {}

const flush = debounce(async () => {
  const patch = pending
  pending = {}
  try {
    const saved = await api.saveSettings(patch)
    state.settings = { ...saved, ...pending }
  } catch (err) {
    toastError(err)
  }
}, 700)

export function setPrefs(patch, { quiet = false } = {}) {
  Object.assign(state.settings, patch)
  Object.assign(pending, patch)
  flush()
  if (!quiet) emit('settings', patch)
}

export function rememberRecent(path) {
  const recent = [path, ...(state.settings.recent || []).filter((p) => p !== path)].slice(0, 20)
  setPrefs({ recent }, { quiet: true })
}

export function toggleBookmark(path) {
  const list = state.settings.bookmarks || []
  const bookmarks = list.includes(path) ? list.filter((p) => p !== path) : [...list, path]
  setPrefs({ bookmarks })
  return bookmarks.includes(path)
}
