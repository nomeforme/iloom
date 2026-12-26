// The tree itself: plain data in, plain data out. No `$` here.
import type { Branch, Loom, Turn } from '../types'

export const EMPTY: Loom = { branches: [], active: null, made: 0 }

export const idOf = (n: number): string =>
  n < 26
    ? String.fromCharCode(97 + n)
    : idOf(Math.floor(n / 26) - 1) + idOf(n % 26)

export const find = (loom: Loom, id: string | null): Branch | undefined =>
  loom.branches.find(b => b.id === id)

export const childrenOf = (loom: Loom, id: string | null): Branch[] =>
  loom.branches.filter(b => b.parent === id)

/**
 * The open branches, depth-first: the order the pane draws and the arrows
 * walk. Each has the rail `tree` would print before it.
 */
export const walk = (
  loom: Loom,
  parent: string | null = null,
  depth = 0,
  before = '',
): { branch: Branch; depth: number; rail: string }[] =>
  childrenOf(loom, parent)
    .filter(b => !b.closed)
    .flatMap((branch, i, all) => {
      const isLast = i === all.length - 1

      return [
        { branch, depth, rail: before + (isLast ? '└─ ' : '├─ ') },
        ...walk(loom, branch.id, depth + 1, before + (isLast ? '   ' : '│  ')),
      ]
    })

/** A branch and all that ever grew under it, closed or not. */
export const under = (loom: Loom, id: string): string[] => [
  id,
  ...childrenOf(loom, id).flatMap(c => under(loom, c.id)),
]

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
      { id, parent, forkedAt, quote, turns: [] },
    ],
    active: id,
    made: loom.made + 1,
  }
}

/** Nothing was answered in it, nor in anything under it that was kept. */
export const isEmpty = (loom: Loom, id: string): boolean =>
  !find(loom, id)?.turns.some(t => t.status === 'done') &&
  childrenOf(loom, id).every(c => c.closed === 'dropped' || isEmpty(loom, c.id))

/** Closes a branch; the parent, or else a neighbour, becomes the active one. */
export const close = (
  loom: Loom,
  id: string,
  closed: 'merged' | 'dropped',
): Loom => {
  const parent = find(loom, id)?.parent ?? null
  const closedAt = find(loom, parent)?.turns.length ?? 0
  const next = patch(loom, id, b => ({ ...b, closed, closedAt }))
  const left = walk(next).map(w => w.branch.id)
  if (loom.active !== null && left.includes(loom.active)) return next
  const order = walk(loom).map(w => w.branch.id)
  const before = order.slice(0, order.indexOf(id))

  return { ...next, active: parent ?? before.at(-1) ?? left[0] ?? null }
}

/** Takes branches, and all under them, off for good. */
export const forget = (loom: Loom, ids: string[]): Loom => {
  const gone = new Set(ids.flatMap(id => under(loom, id)))

  return { ...loom, branches: loom.branches.filter(b => !gone.has(b.id)) }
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

  return walk(loom).find(w => holds(w.branch))?.branch.id ?? null
}

const indent = (text: string) => text.replace(/^(?=.)/gm, '    ')

/**
 * A branch in words, word for word. Whatever grew from it is indented where it
 * came back and closed by name, so it is plain where that ends and this goes
 * on; one that was dropped, or had nothing in it, is only named.
 */
export const transcript = (loom: Loom, id: string): string => {
  const b = find(loom, id)
  if (!b) return ''
  const children = childrenOf(loom, id)
  if (b.closed === 'dropped') {
    return `Not passed on: ${under(loom, id).map(x => `~${x}`).join(', ')} (dropped)`
  }
  if (isEmpty(loom, id)) {
    return [
      `Not passed on: ~${id} (empty)`,
      ...children.map(c => transcript(loom, c.id)),
    ].join('\n')
  }
  // Those still open come back now, after the last turn.
  const cameBack = (at: number) =>
    children
      .filter(c => (c.closedAt ?? b.turns.length) === at)
      .map(c => indent(transcript(loom, c.id)))

  return [
    `Side branch ~${b.id} (off ${b.parent ? `~${b.parent}` : 'main'})`,
    b.quote && `On the passage: "${b.quote}"`,
    ...b.turns.flatMap((t, i) => [
      ...cameBack(i),
      ...(t.status === 'done'
        ? [...t.carried.map(indent), `Q: ${t.q}`, `A: ${t.a}`]
        : []),
    ]),
    ...cameBack(b.turns.length),
    `End of ~${b.id}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Children merged into a branch between two of its turns, both included. */
const mergedIn = (loom: Loom, id: string, from: number, to: number) =>
  childrenOf(loom, id).filter(
    c =>
      c.closed === 'merged' &&
      c.closedAt! >= from &&
      c.closedAt! <= to &&
      !isEmpty(loom, c.id),
  )

/** How many merged children no answer in the branch has taken in yet. */
export const waiting = (loom: Loom, b: Branch): number =>
  mergedIn(
    loom,
    b.id,
    b.turns.findLastIndex(t => t.status === 'done') + 1,
    b.turns.length,
  ).length

/** From main down to a branch: `main › ~a › ~d`. */
export const pathTo = (loom: Loom, id: string | null): string => {
  const steps: string[] = []
  for (let b = find(loom, id); b; b = find(loom, b.parent)) steps.unshift(`~${b.id}`)

  return ['main', ...steps].join(' › ')
}

/** Where a branch stands among its neighbours: `2 of 3 off ~a · below: ~e`. */
export const placeOf = (loom: Loom, id: string): string => {
  const open = walk(loom).map(w => w.branch)
  const b = open.find(x => x.id === id)
  if (!b) return ''
  const beside = open.filter(x => x.parent === b.parent)
  const below = open.filter(x => x.parent === id).map(x => `~${x.id}`)

  return [
    `${beside.indexOf(b) + 1} of ${beside.length} off ${b.parent ? `~${b.parent}` : 'main'}`,
    below.length > 0 && `below: ${below.join(' ')}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The open branches a text points at as `~a`; a path such as `~/x` is none. */
export const pointedAt = (loom: Loom, text: string): string[] => {
  const open = walk(loom).map(w => w.branch.id)
  const ids = [...text.matchAll(/(?<![\w/~])~([a-z]{1,2})(?![\w/])/g)]
    .map(m => m[1]!)
    .filter(id => open.includes(id))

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
 * Not `brief`, it says nothing at all about how to answer.
 */
export const messagesFor = (loom: Loom, id: string, brief = true): Message[] => {
  const line: Branch[] = []
  for (let b = find(loom, id); b; b = find(loom, b.parent)) line.unshift(b)

  const out: Message[] = []
  const say = (role: Message['role'], text: string) =>
    out.push({ role, content: [{ type: 'text', text }] })

  line.forEach((b, depth) => {
    const next = line[depth + 1]
    const turns = next ? b.turns.slice(0, next.forkedAt) : b.turns
    // A quote rides on its branch's first question.
    let opening =
      b.quote && `${depth ? 'Branching again, on' : 'On'} this passage:\n"""\n${b.quote}\n"""`
    let from = 0
    turns.forEach((t, i) => {
      // An unanswered turn has no reply to stand on. It is left out, and what
      // it was bringing in rides on the next one.
      if (t.status !== 'done' && (next || i < turns.length - 1)) return
      const brought = [
        ...mergedIn(loom, b.id, from, i).map(c => transcript(loom, c.id)),
        ...turns.slice(from, i + 1).flatMap(x => x.carried),
      ]
      say(
        'user',
        [brief && out.length === 0 && RULES, opening, ...brought, t.q]
          .filter(Boolean)
          .join('\n\n'),
      )
      if (t.status === 'done') say('assistant', t.a)
      opening = ''
      from = i + 1
    })
  })

  return out
}
