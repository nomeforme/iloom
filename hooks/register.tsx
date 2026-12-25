import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Gone, Turn, View } from '../types'
import {
  EMPTY,
  find,
  grow,
  isEmpty,
  leave,
  messagesFor,
  missing,
  ownerOf,
  patch,
  patchTurn,
  pathTo,
  pointedAt,
  prune,
  rails,
  step,
  transcript,
  walk,
} from './loom'

const PANE = 'iloom'
const DEFAULT_QUESTION = 'Explain this.'
const loomAtom = atom({ plugin: 'iloom', key: 'loom' } as const, EMPTY, {
  shape: 'loom-1',
})
const OPEN: View = { tree: true, text: true }
const viewAtom = atom({ plugin: 'iloom', key: 'view' } as const, OPEN, {
  shape: 'view-1',
})

// One per question in flight, so dropping a branch stops paying for it.
const running = new Map<string, AbortController>()
// Unsent text by field, so walking to another branch and back keeps it.
const drafts = new Map<string, string>()

let used: string | undefined

const fieldOf = (id: string, turns: number) => `ask-${id}-${turns}`
const clip = (s: string, n: number) => {
  const line = s.replace(/\s+/g, ' ').trim()

  return line.length > n ? `${line.slice(0, Math.max(1, n - 1))}…` : line
}

async function show($: EngineInterface, focus: boolean) {
  await $.ui.open({
    id: PANE,
    title: 'iloom',
    columns: 110,
    rows: 18,
    ...(focus ? { focus: true as const } : {}),
  })
}

async function focusActive($: EngineInterface) {
  const loom = await read($, loomAtom)
  const b = find(loom, loom.active)
  if (!b) return
  await $.ui.focus({ requestId: PANE, key: fieldOf(b.id, b.turns.length) })
  await $.ui.scroll({ in: PANE, to: { key: `card-${b.id}` } })
}

const toggle = ($: EngineInterface, half: keyof View) =>
  update($, viewAtom, view => ({ ...view, [half]: !view[half] }))

/** After a change of the tree: the status line, and no pane with no branch. */
async function settle($: EngineInterface) {
  const { branches } = await read($, loomAtom)
  if (branches.length === 0) {
    $.ui.status(undefined)
    await $.ui.close({ id: PANE })

    return
  }
  $.ui.status(`${branches.map(b => `~${b.id}`).join(' ')}`)
}

async function ask($: EngineInterface, id: string, typed: string) {
  const q = typed.trim() || DEFAULT_QUESTION
  let at = -1
  await update($, loomAtom, loom => {
    const b = find(loom, id)
    at = -1
    if (!b || b.turns.at(-1)?.status === 'running') return loom
    at = b.turns.length
    const others = pointedAt(loom, q).filter(x => x !== id)
    const carried = [...b.pending, ...others.map(x => transcript(loom, x))]

    return patch(loom, id, x => ({
      ...x,
      pending: [],
      turns: [...x.turns, { q, a: '', status: 'running', carried }],
    }))
  })
  if (at < 0) return

  // An answer nobody can see is no use: asking unfolds the text.
  await update($, viewAtom, view => ({ ...view, text: true }))

  const stop = new AbortController()
  running.set(id, stop)
  const put = async (change: Partial<Turn>) => {
    await update($, loomAtom, loom => patchTurn(loom, id, at, change))
    // The branch being read stays in view as its answer grows.
    if ((await read($, loomAtom)).active === id) {
      await $.ui.scroll({ in: PANE, to: { key: `card-${id}` } })
    }
  }

  try {
    const prompt = messagesFor(await read($, loomAtom), id)
    // `from: {}` is the main conversation as last sent, whole, off its cache.
    const reply = $.model.stream({ from: {}, prompt }, { signal: stop.signal })
    let text = ''
    let drawn = 0
    for await (const piece of reply) {
      text += piece.text
      const now = await $.clock.now()
      if (now - drawn < 100) continue
      drawn = now
      await put({ a: text })
    }
    const result = await reply.result
    if (result.usage) {
      const u = result.usage
      $.ui.log(
        `~${id}: ${u.cache_read_input_tokens} cached, ${u.cache_creation_input_tokens} written, ${u.input_tokens} in, ${u.output_tokens} out`,
        { to: 'debug' },
      )
    }
    if (result.isAnswered) {
      await put({ a: result.text.trim(), status: 'done' })
    } else {
      const why =
        result.reason === 'api-error'
          ? `${result.error}${result.status ? ` ${result.status}` : ''}`
          : result.reason
      await put({ a: text ? `${text} (cut: ${why})` : `(${why})`, status: 'failed' })
    }
  } catch (error) {
    // Refused before it was sent: most often, main has not said anything yet.
    const why = error instanceof Error ? error.message : String(error)
    const a = why.includes('nothing to read')
      ? '(nothing to branch from yet: say something to Claude first)'
      : `(${why})`
    await put({ a, status: 'failed' })
  } finally {
    if (running.get(id) === stop) running.delete(id)
    // Once the last words are laid out, bring the end of the answer into view.
    await $.clock.sleep(150)
    if ((await read($, loomAtom)).active === id) {
      await $.ui.scroll({ in: PANE, to: { key: `card-${id}` } })
    }
  }
}

/** `from`: the branch to grow when nothing new is highlighted; null is main. */
async function branch(
  $: EngineInterface,
  from: string | null,
  question?: string,
) {
  const selected = await $.ui.selection()
  // The engine keeps answering the last highlight; each one counts once.
  const mark = selected && `${selected.requestId ?? ''}\n${selected.text}`
  const isNew = mark !== undefined && mark !== used
  used = mark
  const quote = isNew ? selected!.text.trim() : ''
  await update($, loomAtom, loom => {
    const parent = !quote
      ? from
      : selected?.requestId
        ? null
        : ownerOf(loom, quote)

    return grow(loom, parent, quote)
  })
  await show($, question === undefined)
  await settle($)
  const { active } = await read($, loomAtom)
  if (question && active) void ask($, active, question)
  else await focusActive($)
}

function stopUnder(loom: typeof EMPTY, id: string) {
  for (const x of [id, ...walk(loom, id).map(w => w.branch.id)]) {
    running.get(x)?.abort()
    running.delete(x)
  }
}

async function drop(
  $: EngineInterface,
  id: string,
  why: Gone['why'] = 'dropped',
) {
  stopUnder(await read($, loomAtom), id)
  await update($, loomAtom, loom => leave(loom, id, why))
  await settle($)
  await focusActive($)
}

/** Folds a branch, children and all, into whatever it grew from. */
async function merge($: EngineInterface, id: string) {
  const loom = await read($, loomAtom)
  const b = find(loom, id)
  if (!b) return
  const under = [b, ...walk(loom, id).map(w => w.branch)]
  if (under.some(x => x.turns.at(-1)?.status === 'running')) {
    $.ui.toast(`~${id} is still answering`)

    return
  }
  // Nothing was learned in it, so there is nothing to hand on.
  if (isEmpty(loom, id)) return drop($, id, 'empty')
  const text = transcript(loom, id)
  if (b.parent) {
    const parent = b.parent
    await update($, loomAtom, l =>
      patch(prune(l, id), parent, p => ({ ...p, pending: [...p.pending, text] })),
    )
  } else {
    // Main has no note of its own, so this one names what main lost.
    const lost = missing(loom, null)
    const kept = await $.session.append({
      message: {
        type: 'user',
        name: 'iloom.merged',
        content: [
          {
            type: 'text',
            text: `The person explored this in a side branch and has now merged it back. It is background on what they understand and care about, not a request.\n\n${text}${lost && `\n${lost}`}`,
          },
        ],
        data: { id, about: clip(b.quote || b.turns[0]?.q || '', 80) },
      },
    })
    if ('deny' in kept) {
      $.ui.toast(`~${id} was not merged: ${kept.deny}`)

      return
    }
    const named = new Set(
      (loom.gone ?? []).filter(g => g.parent === null).map(g => g.id),
    )
    await update($, loomAtom, l => {
      const rest = prune(l, id)

      return { ...rest, gone: (rest.gone ?? []).filter(g => !named.has(g.id)) }
    })
    $.ui.toast(`~${id} merged: Claude reads it with the next message`)
  }
  await settle($)
  await focusActive($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'b',
      description: 'Branch off the highlighted text (or here) into a side thread',
      argumentHint: '[question]',
      immediate: true,
    })
    await $.command.register({
      name: 'loom',
      description: 'Show the side threads; "merge" or "drop" folds them all',
      argumentHint: '[merge|drop]',
      immediate: true,
    })
    // A reload of the mod cuts what was streaming.
    await update($, loomAtom, loom => ({
      ...loom,
      branches: loom.branches.map(b => ({
        ...b,
        turns: b.turns.map(t =>
          t.status === 'running'
            ? { ...t, status: 'failed' as const, a: `${t.a} (cut)`.trim() }
            : t,
        ),
      })),
    }))

    return next(e)
  })

  // Branches hang off one conversation: /clear or /resume leaves them behind.
  on('session.load', async ($, e, next) => {
    const before = await $.session.id()
    const loaded = await next(e)
    if (loaded.id !== undefined && loaded.id !== before) {
      for (const stop of running.values()) stop.abort()
      running.clear()
      await update($, loomAtom, () => EMPTY)
      await settle($)
    }

    return loaded
  })

  on('command.run', { command: 'b' }, async ($, e) => {
    await branch($, null, e.args.trim() || undefined)

    return {}
  })

  on('command.run', { command: 'loom' }, async ($, e) => {
    const { branches } = await read($, loomAtom)
    if (branches.length === 0) {
      return {
        text: 'No side threads. Highlight some text, then press alt+j or type /b <question>.',
        isTextDisplayOnly: true,
      }
    }
    const verb = e.args.trim()
    if (verb === 'merge' || verb === 'drop') {
      // Empty ones go first, so the first real merge can name them.
      const loom = await read($, loomAtom)
      const tops = branches.filter(x => x.parent === null)
      for (const b of [
        ...tops.filter(x => isEmpty(loom, x.id)),
        ...tops.filter(x => !isEmpty(loom, x.id)),
      ]) {
        await (verb === 'merge' ? merge($, b.id) : drop($, b.id))
      }
    } else {
      await show($, true)
      await focusActive($)
    }

    return {}
  })

  on('ui.key', { component: 'Prompt', key: 'j', meta: true }, async $ => {
    await branch($, null)

    return {}
  })

  // Named one by one, so typing in the field never waits on these hooks.
  on(
    'ui.key',
    { component: 'Pane', requestId: PANE, key: ['j', 'm', 'x'], meta: true },
    async ($, e) => {
      const { active } = await read($, loomAtom)
      if (e.key === 'j') await branch($, active)
      else if (active) await (e.key === 'm' ? merge($, active) : drop($, active))

      return {}
    },
  )

  on(
    'ui.key',
    { component: 'Pane', requestId: PANE, key: ['k', 'l'], meta: true },
    async ($, e) => {
      await toggle($, e.key === 'k' ? 'tree' : 'text')
      await focusActive($)

      return {}
    },
  )

  on(
    'ui.key',
    { component: 'Pane', requestId: PANE, key: ['up', 'down'] },
    async ($, e) => {
      await update($, loomAtom, loom => step(loom, e.key === 'up' ? -1 : 1))
      await focusActive($)

      return {}
    },
  )

  // `~a` in a prompt to main hands Claude that branch without closing it.
  on('prompt.submit', async ($, e, next) => {
    const loom = await read($, loomAtom)
    const ids = e.command ? [] : pointedAt(loom, e.text)
    if (ids.length === 0) return next(e)

    return next({
      ...e,
      context: [...(e.context ?? []), ...ids.map(id => transcript(loom, id))],
    })
  })

  on('ui.render', { plugin: 'iloom', component: 'merged' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    const data = (e.props.data ?? {}) as { id?: string; about?: string }

    return (
      <Text dimColor>
        ⤶ ~{data.id ?? '?'} merged · {data.about ?? ''}
      </Text>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Markdown } = $.ui.resolve(e)
    const loom = await read($, loomAtom)
    const view = await read($, viewAtom)
    const wide = e.props.bodyColumns
    const active = find(loom, loom.active)
    const pick = async (id: string) => {
      await update($, loomAtom, l => ({ ...l, active: id }))
      await focusActive($)
    }
    const fold = async (half: keyof View) => {
      await toggle($, half)
      await focusActive($)
    }

    // The tree has a column of its own right of the text. In a pane too slim
    // for two, or with the text folded, it has the whole width.
    const isSplit = view.tree && view.text && wide >= 44
    const treeWide = isSplit
      ? Math.min(38, Math.max(22, Math.floor(wide * 0.34)))
      : wide
    const textWide = isSplit ? wide - treeWide : wide
    const isTreeAlone = view.tree && !view.text

    // Only the text scrolls beside it, so the tree shows what fits, around the
    // active branch; by itself it scrolls.
    const lines = rails(loom)
    const bodyRows = Math.max(4, e.props.scroll.bodyRows - 5)
    const fits = isSplit ? bodyRows - 2 : Math.floor(bodyRows / 3)
    const room = isTreeAlone ? lines.length : Math.max(3, fits)
    const at = lines.findIndex(l => l.branch.id === loom.active)
    const from = Math.max(
      0,
      Math.min(at - Math.floor(room / 2), lines.length - room),
    )
    const shown = lines.slice(from, from + room)
    const hidden = lines.length - shown.length

    const tree = (
      <Box flexDirection="column">
        <Text dimColor>main</Text>
        {shown.map(({ branch: b, rail }) => {
          const isActive = b.id === loom.active
          const last = b.turns.at(-1)
          const about = b.quote || b.turns[0]?.q || 'from here'
          const mark =
            (last?.status === 'running' ? ' …' : '') +
            (b.pending.length ? ` ⤶${b.pending.length}` : '')

          // One row a node, however deep: the rail gives way first, then the label.
          const cols = treeWide - 3
          const deepest = Math.max(4, cols - b.id.length - mark.length - 3)
          const drawn = rail.length > deepest ? `…${rail.slice(1 - deepest)}` : rail
          const left = cols - drawn.length - b.id.length - mark.length - 4

          return (
            <Button key={`node-${b.id}`} plain onPress={() => pick(b.id)}>
              <Text dimColor>{drawn}</Text>
              <Text color={isActive ? 'claude' : 'text'} bold={isActive}>
                {isActive ? '●' : '○'} ~{b.id}
              </Text>
              <Text dimColor>
                {left >= 4 ? ` ${clip(about, left)}` : ''}
              </Text>
              <Text color="claude">{mark}</Text>
            </Button>
          )
        })}
        {hidden > 0 && <Text dimColor>{`… ${hidden} more`}</Text>}
      </Box>
    )

    const text = (
      <Box
        flexDirection="column"
        overflowY="scroll"
        paddingRight={isSplit ? treeWide + 1 : 2}
      >
        {walk(loom).map(({ branch: b, depth }, i) => {
          const isActive = b.id === loom.active
          const turns = isActive ? b.turns : b.turns.slice(-1)
          const indent = Math.min(depth, 6) * 2
          const across = Math.max(4, textWide - 2 - indent)

          return (
            <Box key={`card-${b.id}`} flexDirection="column" marginLeft={indent}>
              {i > 0 && (
                // Solid: a new branch off main. Dashed: a branch of a branch.
                <Text dimColor>{(depth ? '╌' : '─').repeat(across)}</Text>
              )}
              <Button key={`pick-${b.id}`} plain onPress={() => pick(b.id)}>
                <Text color={isActive ? 'claude' : 'inactive'} bold={isActive}>
                  {isActive ? '●' : '○'} ~{b.id}{' '}
                </Text>
                <Text dimColor italic>
                  {b.quote
                    ? `“${clip(b.quote, Math.max(12, across - 10))}”`
                    : 'from here'}
                </Text>
              </Button>
              {turns.map(t => (
                <Box flexDirection="column" marginLeft={2}>
                  <Text dimColor>{`> ${t.q}`}</Text>
                  {t.status === 'failed' ? (
                    <Text color="error">{t.a}</Text>
                  ) : t.a ? (
                    <Markdown text={t.a} />
                  ) : (
                    <Text color="claude">…</Text>
                  )}
                </Box>
              ))}
              {b.pending.length > 0 && (
                <Text dimColor>{`  ⤶ ${b.pending.length} merged in`}</Text>
              )}
            </Box>
          )
        })}
        {/* Above the prompt the pane is as tall as its text: not under the tree. */}
        {isSplit && e.props.placement === 'inline' && (
          <Box height={Math.max(0, shown.length + 1 - loom.branches.length * 3)} />
        )}
      </Box>
    )

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between">
          <Button key="fold-text" plain onPress={() => fold('text')}>
            <Text bold>{view.text ? '▾' : '▸'} text</Text>
            <Text dimColor> alt+l</Text>
          </Button>
          <Text color="claude" wrap="truncate-start">
            {pathTo(loom, loom.active)}
          </Text>
          <Button key="fold-tree" plain onPress={() => fold('tree')}>
            <Text bold>{view.tree ? '▾' : '▸'} tree</Text>
            <Text dimColor> alt+k</Text>
          </Button>
        </Box>
        {isTreeAlone && (
          <Box flexDirection="column" overflowY="scroll">
            {tree}
          </Box>
        )}
        {view.tree && view.text && !isSplit && tree}
        {view.text && text}
        {active && (
          <Box flexDirection="column" marginTop={1}>
            <Input
              key={fieldOf(active.id, active.turns.length)}
              label={`~${active.id}`}
              placeholder={active.turns.length ? 'follow up' : 'ask, or enter to explain'}
              value={drafts.get(fieldOf(active.id, active.turns.length)) ?? ''}
              submitLabel="ask"
              autoFocus
              onInput={value => {
                drafts.set(fieldOf(active.id, active.turns.length), value)
              }}
              onSubmit={async value => {
                drafts.delete(fieldOf(active.id, active.turns.length))
                void ask($, active.id, value)
                await focusActive($)
              }}
            />
            <Box gap={1}>
              <Button key="merge" plain dimColor onPress={() => merge($, active.id)}>
                alt+m merge
              </Button>
              <Text dimColor>·</Text>
              <Button key="drop" plain dimColor onPress={() => drop($, active.id)}>
                alt+x drop
              </Button>
              <Text dimColor>· alt+j branch · ↑↓ switch</Text>
            </Box>
          </Box>
        )}
        {isSplit && (
          // Nothing may stand beside a scrolling Box, so this column floats
          // over the padding the text leaves it, header and footer left clear.
          <Box
            position="absolute"
            top={1}
            bottom={active ? 3 : 0}
            right={0}
            width={treeWide}
            overflow="hidden"
          >
            <Box width={2} flexShrink={0}>
              <Text dimColor>{Array(bodyRows + 5).fill('│').join('\n')}</Text>
            </Box>
            <Box flexDirection="column" flexGrow={1}>
              {tree}
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}
