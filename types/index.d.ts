export type Turn = {
  q: string
  a: string
  status: 'running' | 'done' | 'failed'
  /** Text of other branches carried into this question (`~b`, merged children). */
  carried: string[]
}

export type Branch = {
  /** `a`, `b`, ...: the person writes it `~a`. */
  id: string
  /** The branch it grew from; null for the main conversation. */
  parent: string | null
  /** How many of the parent's turns existed when it forked. */
  forkedAt: number
  quote: string
  turns: Turn[]
  /** Children merged in, waiting to ride on the next question. */
  pending: string[]
}

/** A branch that went without its words being passed on. */
export type Gone = {
  id: string
  /** The nearest branch still there; null for the main conversation. */
  parent: string | null
  why: 'dropped' | 'empty'
}

export type Loom = {
  /** Oldest first. */
  branches: Branch[]
  active: string | null
  /** How many branches were ever made: ids are not reused in a session. */
  made: number
  /** Waiting to be named, once, in the note of whatever they grew from. */
  gone?: Gone[]
}

/** Which halves of the pane are unfolded. */
export type View = { tree: boolean; text: boolean }

declare module 'claude-code' {
  interface PluginState {
    iloom: { loom: Shaped<Loom>; view: Shaped<View> }
  }
  interface PluginComponents {
    iloom: { merged: { text: string; data?: unknown } }
  }
}
