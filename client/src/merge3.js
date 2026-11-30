import { Text, ChangeSet } from '@codemirror/state'
import { Chunk } from '@codemirror/merge'

const doc = (s) => Text.of(s.split('\n'))
const slice = (t, from, to) => t.sliceString(Math.min(from, t.length), Math.min(to, t.length))

function changesOf(a, b) {
  return Chunk.build(a, b).map((ch) => ({
    fromA: ch.fromA, toA: ch.toA,
    spec: { from: Math.min(ch.fromA, a.length), to: Math.min(ch.toA, a.length), insert: slice(b, ch.fromB, ch.toB) },
  }))
}

// Three-way merge by lines: base is the version the user opened, theirs is the
// server's current text, mine is the editor. Blocks changed on one side only are
// combined; if both sides touched the same lines it returns null and the user
// decides block by block.
export function merge3(baseText, theirs, mine) {
  const base = doc(baseText)
  const s = doc(theirs)
  const m = doc(mine)
  const S = changesOf(base, s)
  const M = changesOf(base, m)
  // Only trust the change sets if they rebuild both versions exactly.
  if (!ChangeSet.of(S.map((c) => c.spec), base.length).apply(base).eq(s)) return null
  if (!ChangeSet.of(M.map((c) => c.spec), base.length).apply(base).eq(m)) return null

  const fromServer = []
  for (const a of S) {
    let same = false
    for (const b of M) {
      // Chunks end at the start of the next line, so neighbours share an edge: only a
      // real overlap, or two insertions at the very same spot, is a clash.
      const overlap = (a.fromA < b.toA && b.fromA < a.toA) || (a.fromA === a.toA && b.fromA === b.toA && a.fromA === b.fromA)
      if (overlap) {
        // The very same edit on both sides is agreement, not a conflict.
        if (a.spec.from === b.spec.from && a.spec.to === b.spec.to && a.spec.insert === b.spec.insert) same = true
        else return null
      }
    }
    if (!same) fromServer.push(a.spec)
  }
  const mineSet = ChangeSet.of(M.map((c) => c.spec), base.length)
  const merged = ChangeSet.of(fromServer, base.length).map(mineSet).apply(m)
  return { text: merged.toString(), blocks: fromServer.length }
}
