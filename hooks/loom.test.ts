import { expect, test } from 'claude-code/testing'

import {
  EMPTY,
  close,
  find,
  forget,
  grow,
  isEmpty,
  messagesFor,
  ownerOf,
  patch,
  pathTo,
  placeOf,
  pointedAt,
  transcript,
  waiting,
  walk,
} from './loom'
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

test('closing takes the subtree out of sight and lands on the parent', async () => {
  const loom = close({ ...tree(), active: 'b' }, 'b', 'dropped')
  expect(loom.active).toBe('a')
  expect(walk(close(loom, 'a', 'merged')).length).toBe(0)
  expect(close(loom, 'a', 'merged').active).toBe(null)
  expect(pointedAt(loom, '~a ~b')).toEqual(['a'])
  expect(forget(loom, ['a']).branches.length).toBe(0)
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
  let loom = add(grow(EMPTY, null, ''), 'a', done('first', '1'))
  loom = add(grow(loom, 'a', ''), 'b', done('inner', 'yes'))
  loom = add(close(loom, 'b', 'merged'), 'a', done('after', '2'))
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
  expect(walk(loom).map(r => `${r.rail}${r.branch.id}`)).toEqual([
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
  loom = add(grow(loom, 'a', 'hidden'), 'b', done('hidden', 'hidden'))
  loom = close(grow(loom, 'b', ''), 'b', 'dropped')
  loom = grow(loom, 'a', 'untouched')
  expect(transcript(loom, 'a')).toBe(
    [
      'Side branch ~a (off main)',
      'Q: q',
      'A: yes',
      '    Not passed on: ~b, ~c (dropped)',
      '    Not passed on: ~d (empty)',
      'End of ~a',
    ].join('\n'),
  )
})

test('a merged child outlives a question that failed', async () => {
  let loom = grow(EMPTY, null, '')
  expect(isEmpty(loom, 'a')).toBe(true)
  loom = add(grow(loom, 'a', ''), 'b', done('inner', 'kept'))
  loom = close(loom, 'b', 'merged')
  loom = add(loom, 'a', { ...open('q1'), status: 'failed', a: '(cut)' })
  expect(isEmpty(loom, 'a')).toBe(false)
  expect(waiting(loom, find(loom, 'a')!)).toBe(1)
  expect(transcript(loom, 'a').includes('A: kept')).toBe(true)

  // The retry brings it, once, and so does every question after.
  const count = (l: Loom) => JSON.stringify(messagesFor(l, 'a')).split('A: kept').length - 1
  expect(count(add(loom, 'a', open('q2')))).toBe(1)
  loom = add(loom, 'a', done('q2', 'a2'))
  expect(waiting(loom, find(loom, 'a')!)).toBe(0)
  expect(count(add(loom, 'a', open('q3')))).toBe(1)
})

test('what a failed question pointed at rides on the next', async () => {
  let loom = grow(EMPTY, null, '')
  loom = add(loom, 'a', { ...open('see ~z'), status: 'failed', carried: ['Z said'] }, open('again'))
  expect(JSON.stringify(messagesFor(loom, 'a')).includes('Z said')).toBe(true)
})

test('with brief off, only the passage and the question are sent', async () => {
  let loom = add(grow(EMPTY, null, 'the passage'), 'a', open('why?'))
  expect(messagesFor(loom, 'a', false)[0]!.content[0]!.text).toBe(
    'On this passage:\n"""\nthe passage\n"""\n\nwhy?',
  )
  loom = add(grow(EMPTY, null, ''), 'a', open('why?'))
  expect(messagesFor(loom, 'a', false)[0]!.content[0]!.text).toBe('why?')
  expect(messagesFor(loom, 'a')[0]!.content[0]!.text.includes('ONE short')).toBe(true)
})

test('focus names the neighbours still open', async () => {
  let loom = grow(grow(grow(EMPTY, null, ''), null, ''), 'b', '')
  loom = close(grow(loom, 'b', ''), 'd', 'dropped')
  expect(placeOf(loom, 'b')).toBe('2 of 2 off main · below: ~c')
  expect(placeOf(loom, 'c')).toBe('1 of 1 off ~b')
})
