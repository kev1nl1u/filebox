// App-wide state and a minimal event bus. Views subscribe to what they show.
export const state = {
  me: null,
  settings: null,
  drafts: new Set(), // paths with an unsaved local draft
  folder: null, // { dir, entries } of the folder on screen
  selecting: false,
  selected: new Set(),
  clipboard: null, // { op: 'move' | 'copy', items: [entry] }
  route: null,
  fileDirty: false,
}

const listeners = new Map()

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set())
  listeners.get(event).add(fn)
  return () => listeners.get(event).delete(fn)
}

export function emit(event, data) {
  for (const fn of listeners.get(event) || []) fn(data)
}
