import type { Notice } from './notices.ts'
import type { Artifact, Workspace } from './spaces.ts'

/** What a workspace's main session says about it, kept to five lines it rewrites at the end of every turn. */
export interface Brief { goal: string; now: string; running: string; needs: string; next: string; at: number }
export const BRIEF_LINES = [['goal', 'Goal'], ['now', 'Now'], ['running', 'Running'], ['needs', 'Needs you'], ['next', 'Next']] as const
export type BriefLine = (typeof BRIEF_LINES)[number][0]
const LONGEST = 200

/** One line each: what is given replaces, what is not keeps the line it had. */
export function setBrief(before: Brief | null | undefined, given: Partial<Record<BriefLine, unknown>>, at: number): Brief {
  const line = (key: BriefLine) => {
    const value = given[key]
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, LONGEST) : before?.[key] ?? ''
  }
  return { goal: line('goal'), now: line('now'), running: line('running'), needs: line('needs'), next: line('next'), at }
}

export type SinceKind = 'turn' | 'done' | 'failed' | 'needs' | 'note' | 'artifact' | 'commit' | 'pr'
/** Something that happened in a workspace, as the app saw it, not as a model told it. */
export interface SinceItem { kind: SinceKind; at: number; title: string; detail: string }
export interface SinceCommit { sha: string; at: number; subject: string }
export interface SincePR { number: number; title: string; state: string; at: number }

const NOTICE_KIND: Record<Notice['kind'], (master: boolean) => SinceKind> = {
  answer: (master) => (master ? 'turn' : 'done'), long: (master) => (master ? 'turn' : 'done'),
  error: () => 'failed', question: () => 'needs', note: () => 'note', comment: () => 'note',
}
const SHOWN = 30

/** What happened in a workspace after `since`, newest first. */
export function sinceOf({ workspace, since, notices, sessionIDs, artifacts, commits, prs }: {
  workspace: Workspace; since: number; notices: Notice[]; sessionIDs: Set<string>; artifacts: Artifact[]; commits: SinceCommit[]; prs: SincePR[]
}): SinceItem[] {
  const items: SinceItem[] = [
    ...notices.filter((notice) => notice.at > since && (notice.where?.workspaceID === workspace.id || (!!notice.sessionID && sessionIDs.has(notice.sessionID))))
      .map((notice) => ({ kind: NOTICE_KIND[notice.kind](notice.sessionID === workspace.managerID), at: notice.at, title: notice.title, detail: notice.body.split('\n')[0] })),
    ...artifacts.filter((artifact) => artifact.workspaceID === workspace.id && artifact.updatedAt > since)
      .map((artifact) => ({ kind: 'artifact' as const, at: artifact.updatedAt, title: `${artifact.title} changed`, detail: artifact.last && !artifact.last.ok ? 'Its command failed.' : '' })),
    ...commits.filter((commit) => commit.at > since).map((commit) => ({ kind: 'commit' as const, at: commit.at, title: commit.subject, detail: commit.sha.slice(0, 7) })),
    ...prs.filter((pr) => pr.at > since).map((pr) => ({ kind: 'pr' as const, at: pr.at, title: `#${pr.number} ${pr.title}`, detail: pr.state })),
  ]
  return items.sort((a, b) => b.at - a.at).slice(0, SHOWN)
}
