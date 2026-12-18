import type { Artifact } from './spaces.ts'

/** Windows, not sessions: an ask becomes an HTML window that the workspace's main session edits in place. */
export interface Ask { at: number; text: string }
export interface AnswerVersion { at: number; content: string }

export const VERSIONS_KEPT = 50
export const ROUTE_MAX = 60
export const ANSWER_SIZE = { w: 40, h: 50 }

export const isAnswer = (artifact: Pick<Artifact, 'asks'>) => (artifact.asks?.length ?? 0) > 0
/** Asked after its last version: the main session or a worker is on it. */
export const thinking = (artifact: Pick<Artifact, 'asks' | 'versions'>) => (artifact.asks?.at(-1)?.at ?? 0) > (artifact.versions?.at(-1)?.at ?? 0)

/** An answer window keeps every page it is given: the person steps through them and sees what each changed. */
export function withVersion(artifact: Pick<Artifact, 'asks' | 'versions' | 'content'>, content: string | undefined, at: number): Pick<Artifact, 'versions'> {
  if (!artifact.asks?.length || content === undefined || content === artifact.content) return {}
  return { versions: [...(artifact.versions ?? []), { at, content }].slice(-VERSIONS_KEPT) }
}

/** A window is named after the ask that made it, on one line. */
export function askTitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

/** Where an answer is placed: the point asked at, kept on the screen. */
export function answerRect(x: unknown, y: unknown): { x: number; y: number; w: number; h: number } | undefined {
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined
  return { x: Math.min(100 - ANSWER_SIZE.w, Math.max(0, x)), y: Math.min(100 - ANSWER_SIZE.h, Math.max(0, y)), ...ANSWER_SIZE }
}

/** What the main session gets: the person's words first, so a first ask still names the workspace. */
export function askMessage(artifact: Pick<Artifact, 'id' | 'title'>, said: string, edit: boolean): string {
  return `${said}\n\n(Asked in answer window ${artifact.id} "${artifact.title}": ${edit ? 'rewrite it in place' : 'a new window'}. Answer by writing that artifact with update_artifact, as the answer-window rules say.)`
}

export const ANSWER_RULES = 'Answer windows: the person asks by double-clicking a screen, and each ask reaches you naming its window. You are the router. '
  + 'Answer every ask by writing that window\'s artifact with update_artifact as one whole HTML page, never in chat; reply in chat with one line. '
  + 'Write the page like a short report: the answer in one line on top, then chapters as <details open><summary>Title</summary>...</details>, '
  + 'a table for anything with two attributes or more, inline SVG for structure and numbers, never a wall of text. '
  + 'A later ask in the same window: rewrite the page so it answers that too and keep what still holds; the window shows the person what changed. '
  + 'Never run long tool chains yourself: work that takes more than a minute goes to a sub-session (start_subsession) told to write that artifact, and you set its route to "sent to <the sub-session\'s title>"; '
  + 'a quick lookup goes to a throwaway subagent (the Task tool). When the answer belongs in another window, make one (add_artifact, view html) and set this one\'s route to "new window".'
