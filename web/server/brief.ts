import type express from 'express'
import { sinceOf, type SinceCommit } from '../shared/brief.ts'
import type { PullRequest } from '../shared/types.ts'
import { git } from './git.ts'
import type { AppState } from './state.ts'

const COMMITS_EACH = 10

/** The commits made in a checkout after a moment, by when they were committed. */
async function commitsSince(path: string, since: number): Promise<SinceCommit[]> {
  // git reads --since=@0 as now.
  const out = await git(path, ['log', ...(since > 0 ? [`--since=@${Math.floor(since / 1000)}`] : []), '--format=%H%x1f%ct%x1f%s', '-n', String(COMMITS_EACH)])
  return out.split('\n').map((line) => line.split('\x1f')).filter((parts) => parts.length === 3)
    .map(([sha, at, subject]) => ({ sha, at: Number(at) * 1000, subject }))
}

/** "Since you looked": built from what the app saw happen, never from what a model says. */
export function mountBrief(app: express.Express, { state, prsOf }: { state: AppState; prsOf: (projectID: string) => PullRequest[] }) {
  app.get('/api/workspace/:id/since', async (request, response) => {
    const workspace = state.workspaces.find((entry) => entry.id === request.params.id)
    if (!workspace) { response.status(404).json({ error: 'That workspace is gone.' }); return }
    const since = Number(request.query.t) || 0
    const sessions = state.sessions.filter((session) => session.workspaceID === workspace.id)
    // The project's own checkout is everyone's: only the worktrees its sessions work in are this workspace's.
    const checkouts = state.worktrees.filter((worktree) => !worktree.isArchived && !worktree.isMain && sessions.some((session) => session.worktreeID === worktree.id))
    const seen = new Set<string>()
    const commits = (await Promise.all(checkouts.map((worktree) => commitsSince(worktree.path, since)))).flat().filter((commit) => !seen.has(commit.sha) && !!seen.add(commit.sha))
    const branches = new Set(checkouts.map((worktree) => worktree.branch))
    const prs = prsOf(workspace.projectID).filter((pr) => branches.has(pr.headRefName))
      .map((pr) => ({ number: pr.number, title: pr.title, state: pr.state, at: Date.parse(pr.updatedAt) }))
    response.json({ items: sinceOf({ workspace, since, notices: state.notices, sessionIDs: new Set(sessions.map((session) => session.id)), artifacts: state.artifacts, commits, prs }) })
  })
}
