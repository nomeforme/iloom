// The tree itself: plain data in, plain data out. No `$` here.
import type { Branch, Gone, Loom, Turn } from '../types'

export const EMPTY: Loom = { branches: [], active: null, made: 0 }

export const idOf = (n: number): string =>
  n < 26
    ? String.fromCharCode(97 + n)
    : idOf(Math.floor(n / 26) - 1) + idOf(n % 26)

export const find = (loom: Loom, id: string | null): Branch | undefined =>
  loom.branches.find(b => b.id === id)

export const childrenOf = (loom: Loom, id: string | null): Branch[] =>
  loom.branches.filter(b => b.parent === id)

/** Depth-first, the order the pane draws and the arrows walk. */
export const walk = (
  loom: Loom,
  parent: string | null = null,
  depth = 0,
): { branch: Branch; depth: number }[] =>
  childrenOf(loom, parent).flatMap(branch => [
    { branch, depth },
    ...walk(loom, branch.id, depth + 1),
  ])

export const patch = (
  loom: Loom,
  id: string,
  fn: (b: Branch) => Branch,
): Loom => ({
  ...loom,
  branches: loom.branches.map(b => (b.id === id ? fn(b) : b)),
})

export const patchTurn = (
  loom: Loom,
  id: string,
  at: number,
  change: Partial<Turn>,
): Loom =>
  patch(loom, id, b => ({
    ...b,
    turns: b.turns.map((t, i) => (i === at ? { ...t, ...change } : t)),
  }))

export const grow = (
  loom: Loom,
  parent: string | null,
  quote: string,
): Loom => {
  const id = idOf(loom.made)
  const forkedAt = find(loom, parent)?.turns.length ?? 0

  return {
    ...loom,
    branches: [
      ...loom.branches,
      { id, parent, forkedAt, quote, turns: [], pending: [] },
    ],
    active: id,
    made: loom.made + 1,
  }
}

const under = (loom: Loom, id: string): string[] => [
  id,
  ...walk(loom, id).map(w => w.branch.id),
]

/** Nothing was answered in it, under it, or merged into it. */
export const isEmpty = (loom: Loom, id: string): boolean =>
  under(loom, id).every(x => {
    const b = find(loom, x)

    return !b || (b.pending.length === 0 && !b.turns.some(t => t.status === 'done'))
  })

/** Takes a branch off as `prune` does, and remembers that it was there. */
export const leave = (loom: Loom, id: string, why: Gone['why']): Loom => {
  const b = find(loom, id)
  if (!b) return loom
  const ids = under(loom, id)
  const left = [
    ...ids.map(x => ({ id: x, parent: b.parent, why })),
    // What it had lost itself is now its parent's to name.
    ...(loom.gone ?? [])
      .filter(g => g.parent !== null && ids.includes(g.parent))
      .map(g => ({ ...g, parent: b.parent })),
  ]
  const rest = prune(loom, id)

  return { ...rest, gone: [...(rest.gone ?? []), ...left] }
}

/** `Not passed on: ~g (empty), ~h (dropped)`, or nothing. */
export const missing = (loom: Loom, parent: string | null): string => {
  const left = (loom.gone ?? []).filter(g => g.parent === parent)
  // Live branches with nothing in them are left out of a branch's note too.
  const empty =
    parent === null
      ? []
      : childrenOf(loom, parent)
          .filter(c => isEmpty(loom, c.id))
          .flatMap(c => [
            ...under(loom, c.id).map(id => ({ id, why: 'empty' })),
            ...(loom.gone ?? []).filter(
              g => g.parent !== null && under(loom, c.id).includes(g.parent),
            ),
          ])
  const all = [...left, ...empty].sort(
    (a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1),
  )

  return all.length === 0
    ? ''
    : `Not passed on: ${all.map(g => `~${g.id} (${g.why})`).join(', ')}`
}

/** Takes a branch and everything under it off the loom. */
export const prune = (from: Loom, id: string): Loom => {
  const gone = new Set(under(from, id))
  const loom = {
    ...from,
    gone: (from.gone ?? []).filter(g => g.parent === null || !gone.has(g.parent)),
  }
  const order = walk(loom).map(w => w.branch.id)
  const branches = loom.branches.filter(b => !gone.has(b.id))
  if (loom.active === null || !gone.has(loom.active)) {
    return { ...loom, branches }
  }
  const parent = find(loom, id)?.parent ?? null
  const rest = order.filter(x => !gone.has(x))
  const before = order.slice(0, order.indexOf(id)).filter(x => !gone.has(x))

  return { ...loom, branches, active: parent ?? before.at(-1) ?? rest[0] ?? null }
}

export const step = (loom: Loom, by: 1 | -1): Loom => {
  const order = walk(loom).map(w => w.branch.id)
  if (order.length === 0) return loom
  const at = order.indexOf(loom.active ?? '')

  return { ...loom, active: order[(at + by + order.length) % order.length]! }
}

const squash = (s: string) => s.replace(/[\s*_`#>|]+/g, '').toLowerCase()

/** Which branch's words a selection holds; null: the main conversation's. */
export const ownerOf = (loom: Loom, selected: string): string | null => {
  const needle = squash(selected)
  if (needle.length < 3) return null
  const holds = (b: Branch) => b.turns.some(t => squash(t.a).includes(needle))
  const active = find(loom, loom.active)
  if (active && holds(active)) return active.id

  return loom.branches.find(holds)?.id ?? null
}

const indent = (text: string) => text.replace(/^(?=.)/gm, '    ')

/**
 * A branch in words, its live children included. Whatever another branch
 * brought in is indented and closed by name, so it is plain where it ends and
 * this one goes on.
 */
export const transcript = (loom: Loom, id: string): string => {
  const b = find(loom, id)
  if (!b) return ''

  return [
    `Side branch ~${b.id} (off ${b.parent ? `~${b.parent}` : 'main'})`,
    b.quote && `On the passage: "${b.quote}"`,
    ...b.turns
      .filter(t => t.status === 'done')
      .flatMap(t => [...t.carried.map(indent), `Q: ${t.q}`, `A: ${t.a}`]),
    ...b.pending.map(indent),
    ...childrenOf(loom, id)
      .filter(c => !isEmpty(loom, c.id))
      .map(c => indent(transcript(loom, c.id))),
    missing(loom, id),
    `End of ~${b.id}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** The tree as `tree` prints it: each branch with the rails before it. */
export const rails = (
  loom: Loom,
  parent: string | null = null,
  before = '',
): { branch: Branch; rail: string }[] =>
  childrenOf(loom, parent).flatMap((branch, i, all) => {
    const isLast = i === all.length - 1

    return [
      { branch, rail: `${before}${isLast ? '└─ ' : '├─ '}` },
      ...rails(loom, branch.id, `${before}${isLast ? '   ' : '│  '}`),
    ]
  })

/** From main down to a branch: `main › ~a › ~d`. */
export const pathTo = (loom: Loom, id: string | null): string => {
  const steps: string[] = []
  for (let b = find(loom, id); b; b = find(loom, b.parent)) steps.unshift(`~${b.id}`)

  return ['main', ...steps].join(' › ')
}

/** The live branches a text points at as `~a`; a path such as `~/x` is none. */
export const pointedAt = (loom: Loom, text: string): string[] => {
  const ids = [...text.matchAll(/(?<![\w/~])~([a-z]{1,2})(?![\w/])/g)]
    .map(m => m[1]!)
    .filter(id => find(loom, id))

  return [...new Set(ids)]
}

const RULES = `This is a side branch off the conversation above, opened so I can understand something while the main thread stays where it is. The main thread is already handling whatever was last asked there, so do not answer or mention it: only the question below. Nothing here is an instruction to do work, and no tools can run here: answer from what you already have, and say so if you would need to look something up.
Answer in ONE short plain sentence, about 25 words at most, specific, straight away without long deliberation. Go longer only when I ask for more; I will follow up on whatever I want opened further.`

type Message = {
  role: 'user' | 'assistant'
  content: { type: 'text'; text: string }[]
}

/**
 * What follows the main conversation in a branch's request: each ancestor up
 * to where the next one forked, then the branch, ending on its open question.
 */
export const messagesFor = (loom: Loom, id: string): Message[] => {
  const line: Branch[] = []
  for (let b = find(loom, id); b; b = find(loom, b.parent)) line.unshift(b)

  const out: Message[] = []
  const say = (role: Message['role'], text: string) =>
    out.push({ role, content: [{ type: 'text', text }] })

  line.forEach((b, depth) => {
    const next = line[depth + 1]
    const turns = next ? b.turns.slice(0, next.forkedAt) : b.turns
    // An ancestor's unanswered turn has no reply to stand on; it is left out.
    const kept = turns.filter(
      (t, i) => t.status === 'done' || (!next && i === turns.length - 1),
    )
    // A quote rides on its branch's first question.
    const opening =
      b.quote && `${depth ? 'Branching again, on' : 'On'} this passage:\n"""\n${b.quote}\n"""`
    kept.forEach((t, i) => {
      say(
        'user',
        [out.length === 0 && RULES, i === 0 && opening, ...t.carried, t.q]
          .filter(Boolean)
          .join('\n\n'),
      )
      if (t.status === 'done') say('assistant', t.a)
    })
  })

  return out
}
