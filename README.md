# iloom

Branch side questions off any part of a Claude Code reply, then fold them back in.

```
▾ text alt+l            main › ~a › ~b            ▾ tree alt+k
○ ~a from here                        │ main
  > what is a CRDT?                   │ ├─ ○ ~a what is a CRDT?
  A data structure that lets many     │ │  └─ ● ~b merge automat…
  copies merge automatically.         │ └─ ○ ~c what is OT?
  ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌    │
  ● ~b "merge automatically"          │
```

## Why

A conversation is a line. Understanding is a tree: one reply can raise three questions, and each answer can raise more.

On a line, every side question pushes the main work further away, so you either derail the thread or don't ask. iloom gives those questions somewhere else to go:

- **A question starts from a passage.** Highlight the words you mean instead of describing them.
- **A branch knows what main knows.** It sees the whole conversation, not a summary, plus the branches it grew from.
- **Branches run in parallel.** Ask several at once while Claude keeps working in the main thread.
- **Answers are one sentence.** If you want more, ask again or branch again. Or press `alt+v` to lift the limit.
- **You decide what comes back.** Merge a branch and Claude reads it as background. Drop it and only its letter is passed on.

When the last branch closes, so does the pane, and you are back in plain Claude Code.

## Install

At the prompt of a terminal session:

```
/plugin install iloom --marketplace nomeforme/iloom
```

Or from a shell:

```
claude plugin install iloom --marketplace nomeforme/iloom
```

It uses the Claude Code login you already have. Highlighting needs the fullscreen layout: `"tui": "fullscreen"` in your Claude Code settings. Built and tested in the terminal on Claude Code 2.1.358.

## Use

1. Highlight part of a reply and press `alt+j`.
2. Type a question, or press Enter for "explain this".
3. Press `alt+m` to merge the branch, or `alt+x` to drop it.

| Key or command | What it does |
| --- | --- |
| `alt+j` | branch off the highlight; inside a branch, make a branch of that branch |
| `/b <question>` | branch and ask in one line |
| `↑` `↓`, or click | switch branch |
| `alt+m` | merge into the parent; a top-level branch merges into main |
| `alt+x` | drop, along with any branches under it |
| `alt+s` | solo: only the current branch, with its path and place in the tree |
| `alt+k`, `alt+l` | fold the tree, fold the text |
| `alt+v` | brief on (default): branches are told to answer in one sentence. Off: no extra instructions are sent at all. Stays as you set it, across sessions |
| `~a` in any question or prompt | point at another branch without closing it |
| `/loom` | go back to the pane |
| `/loom merge`, `/loom drop` | close every branch at once |
| `ctrl+x tab`, `esc` | move the keyboard into the pane, and back out |

## What to expect

- **Usage:** each question resends the main conversation, normally read from the prompt cache, and counts towards your usage. Branches use the main conversation's model.
- **No tools:** a branch answers from what is already in the conversation. It can't read files or run commands.
- **Lifetime:** branches last as long as the session. `/clear` removes them.
- **Limits:** there is no cap on depth or number. Claude Code limits the sidebar to 45% of the terminal; drag its edge to resize it. Or press `tab` to leave the text field, then `ctrl+x ←` or `ctrl+x →`; `shift+tab` goes back.

## How it works

iloom is a Claude Code plugin made of one hooks module, with no dependencies.

- [`hooks/loom.ts`](hooks/loom.ts) is the tree as plain data: growing, closing, what a branch sends, and what a merge says. What `brief` adds is the `RULES` text.
- [`hooks/register.tsx`](hooks/register.tsx) connects it to Claude Code: keys, commands, the pane and streaming.

To work on it, clone the repo and run `bin/iloom`, which starts `claude` with this folder loaded and takes any `claude` flag.

```
claude plugin test .
claude plugin validate .
```

## License

[MIT](LICENSE)
