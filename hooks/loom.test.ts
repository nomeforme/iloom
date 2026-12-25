import { expect, test } from 'claude-code/testing'

import { EMPTY, find, grow, isEmpty, leave, messagesFor, missing, ownerOf, patch, pathTo, pointedAt, prune, rails, transcript } from './loom'
import type { Loom, Turn } from '../types'

const done = (q: string, a: string): Turn => ({ q, a, status: 'done', carried: [] })
const open = (q: string): Turn => ({ q, a: '', status: 'running', carried: [] })
const add = (loom: Loom, id: string, ...turns: Turn[]) =>
  patch(loom, id, b => ({ ...b, turns: [...b.turns, ...turns] }))

const tree = () => {
  let loom = add(grow(EMPTY, null, 'quote A'), 'a', done('qa1', 'answer one'))
  loom = grow(loom, 'a', 'one')
  loom = add(loom, 'a', done('qa2', 'answer two'))

  return add(loom, 'b', open('qb1'))
}

test('a nested branch sends its ancestors only up to the fork', async () => {
  const sent = messagesFor(tree(), 'b')
  expect(sent.map(m => m.role)).toEqual(['user', 'assistant', 'user'])
  const text = JSON.stringify(sent)
  expect(text.includes('quote A')).toBe(true)
  expect(text.includes('qb1')).toBe(true)
  expect(text.includes('qa2')).toBe(false)
})

test('a failed turn never breaks the alternation of roles', async () => {
  let loom = grow(EMPTY, null, 'x')
  loom = add(loom, 'a', { ...open('q1'), status: 'failed', a: '(aborted)' }, open('q2'))
  expect(messagesFor(loom, 'a').map(m => m.role)).toEqual(['user'])
})

test('pruning takes the subtree and lands on the parent', async () => {
  const loom = prune({ ...tree(), active: 'b' }, 'b')
  expect(loom.active).toBe('a')
  expect(prune(loom, 'a').branches.length).toBe(0)
  expect(prune(loom, 'a').active).toBe(null)
})

test('selections find their branch, references only live ones', async () => {
  const loom = tree()
  expect(ownerOf(loom, 'answer\n  two')).toBe('a')
  expect(ownerOf(loom, 'elsewhere')).toBe(null)
  expect(pointedAt(loom, 'compare ~a and ~b, not ~/a or ~z')).toEqual(['a', 'b'])
  expect(transcript(loom, 'a').includes('answer two')).toBe(true)
  expect(find(loom, 'b')?.forkedAt).toBe(1)
})

test('a merged child is indented and closed before its parent goes on', async () => {
  let loom = grow(EMPTY, null, '')
  const child = 'Side branch ~b (off ~a)\nQ: inner\nA: yes\nEnd of ~b'
  loom = add(loom, 'a', done('first', '1'), { ...done('after', '2'), carried: [child] })
  expect(transcript(loom, 'a')).toBe(
    [
      'Side branch ~a (off main)',
      'Q: first',
      'A: 1',
      '    Side branch ~b (off ~a)',
      '    Q: inner',
      '    A: yes',
      '    End of ~b',
      'Q: after',
      'A: 2',
      'End of ~a',
    ].join('\n'),
  )
})

test('the tree draws its rails and names the path', async () => {
  let loom = grow(grow(grow(EMPTY, null, ''), 'a', ''), 'b', '')
  loom = grow(grow(loom, 'a', ''), null, '')
  expect(rails(loom).map(r => `${r.rail}${r.branch.id}`)).toEqual([
    '├─ a',
    '│  ├─ b',
    '│  │  └─ c',
    '│  └─ d',
    '└─ e',
  ])
  expect(pathTo(loom, 'c')).toBe('main › ~a › ~b › ~c')
})

test('empty and dropped branches are named, not written out', async () => {
  let loom = add(grow(EMPTY, null, ''), 'a', done('q', 'yes'))
  loom = grow(grow(loom, 'a', 'secret'), 'b', '')
  loom = leave(loom, 'b', 'dropped')
  loom = grow(loom, 'a', 'untouched')
  expect(transcript(loom, 'a')).toBe(
    [
      'Side branch ~a (off main)',
      'Q: q',
      'A: yes',
      'Not passed on: ~b (dropped), ~c (dropped), ~d (empty)',
      'End of ~a',
    ].join('\n'),
  )
  expect(prune(loom, 'a').gone).toEqual([])
  // Dropping the parent hands the names on to main.
  expect(missing(leave(loom, 'a', 'dropped'), null)).toBe(
    'Not passed on: ~a (dropped), ~b (dropped), ~c (dropped), ~d (dropped)',
  )
})

test('a branch holding only a merged child is not empty', async () => {
  let loom = grow(EMPTY, null, '')
  expect(isEmpty(loom, 'a')).toBe(true)
  loom = patch(loom, 'a', b => ({ ...b, pending: ['Side branch ~b'] }))
  expect(isEmpty(loom, 'a')).toBe(false)
})
