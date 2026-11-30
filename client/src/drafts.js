// Unsaved edits survive the PWA being closed in the background: each open file
// with changes keeps a draft in IndexedDB until it is saved or discarded.
let dbp

function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('filebox', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('drafts', { keyPath: 'path' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbp
}

async function tx(mode, fn) {
  const d = await db()
  return new Promise((resolve, reject) => {
    const t = d.transaction('drafts', mode)
    const out = fn(t.objectStore('drafts'))
    t.oncomplete = () => resolve(out?.result)
    t.onerror = () => reject(t.error)
  })
}

export const drafts = {
  get: (path) => tx('readonly', (s) => s.get(path)).catch(() => undefined),
  put: (draft) => tx('readwrite', (s) => s.put(draft)).catch(() => {}),
  del: (path) => tx('readwrite', (s) => s.delete(path)).catch(() => {}),
  keys: async () => new Set((await tx('readonly', (s) => s.getAllKeys()).catch(() => [])) || []),
  clear: () => tx('readwrite', (s) => s.clear()).catch(() => {}),
}
