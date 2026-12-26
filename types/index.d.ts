export type Turn = {
  q: string
  a: string
  status: 'running' | 'done' | 'failed'
  /** What the branches this question points at (`~b`) said when it was asked. */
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
  /** Closed branches stay, unseen, until main has been told of them. */
  closed?: 'merged' | 'dropped'
  /** How many of the parent's turns existed when it closed. */
  closedAt?: number
}

export type Loom = {
  /** Oldest first. */
  branches: Branch[]
  active: string | null
  /** How many branches were ever made: ids are not reused in a session. */
  made: number
}

/** Which halves of the pane are unfolded; in `focus`, the active branch alone. */
export type View = { tree: boolean; text: boolean; focus?: boolean }

declare module 'claude-code' {
  interface PluginState {
    /** `brief`: whether branches are told to answer in one sentence. */
    iloom: { loom: Shaped<Loom>; view: Shaped<View>; brief: boolean }
  }
  interface PluginComponents {
    iloom: { merged: { text: string; data?: unknown } }
  }
}
