import { relative } from 'node:path'
import { reviewName, reviewRef, type ReviewTarget } from '../shared/spaces.ts'
import { fetchBranch, git, gitResult, resolveRef } from './git.ts'
import type { PullRequestNames } from './github.ts'

/** A branch or pull request as a review shows it with no checkout: two commits, and what they are called. */
export interface BranchReview {
  /** Where it is now, and where it left its base. */
  head: string
  from: string
  branch: string
  base: string
  title: string | null
}

const commitAt = async (repo: string, ref: string) => (await git(repo, ['rev-parse', '--verify', '-q', `${ref}^{commit}`])).trim() || null
const prHead = (number: number) => `refs/orch/pr/${number}`

/** The branch as it is here, or as origin has it when that is only further along. */
async function branchHead(repo: string, name: string): Promise<string | null> {
  // "origin/x" is how a branch that is only on the remote is listed.
  const local = await commitAt(repo, `refs/heads/${name}`)
  const remote = await commitAt(repo, `refs/remotes/origin/${name.replace(/^origin\//, '')}`)
  if (!local || !remote) return local ?? remote
  return (await gitResult(repo, ['merge-base', '--is-ancestor', local, remote])).ok ? remote : local
}

const fetching = new Map<string, Promise<unknown>>()
/** One fetch of a thing at a time: git locks the ref it writes. */
const once = (key: string, fetch: () => Promise<unknown>) => {
  const run = fetching.get(key) ?? fetch().finally(() => fetching.delete(key))
  fetching.set(key, run)
  return run
}

/**
 * What a target is in this repository. Nothing is checked out and no branch moves: a pull request's
 * head is fetched to a ref of the app's own. `fresh` asks origin again first.
 */
export async function branchReview(repo: string, target: ReviewTarget, options: {
  fresh: boolean
  /** The pull request's branch names and title, from a listing or from GitHub. */
  names: (number: number) => Promise<PullRequestNames | null>
  /** What a branch is measured against when the target does not say. */
  baseOf: (branch: string) => Promise<string>
}): Promise<BranchReview> {
  const pr = 'pr' in target ? target.pr : null
  const names = pr ? await options.names(pr) : null
  const branch = 'pr' in target ? names?.headRefName ?? `#${target.pr}` : target.branch
  const base = ('pr' in target ? names?.baseRefName : target.base) ?? await options.baseOf(branch)
  const read = () => (pr ? commitAt(repo, prHead(pr)) : branchHead(repo, branch))
  let head = await read()
  if (!head || options.fresh) {
    await once(`${repo} ${reviewRef(target)}`, () => (pr
      ? gitResult(repo, ['fetch', '--quiet', '--no-tags', 'origin', `+refs/pull/${pr}/head:${prHead(pr)}`], 15_000)
      : fetchBranch(repo, branch.replace(/^origin\//, ''))))
    await once(`${repo} base ${base}`, () => fetchBranch(repo, base))
    head = await read()
  }
  if (!head) throw new Error(`${reviewName(target)} is not in this repository or on its origin.`)
  const from = await commitAt(repo, await resolveRef(repo, base))
  if (!from) throw new Error(`${base}, which ${reviewName(target)} is compared with, is not in this repository.`)
  return { head, from: (await git(repo, ['merge-base', from, head])).trim() || from, branch, base, title: names?.title ?? null }
}

/** A file as it is at a commit, or null when it is not there. */
export async function fileAt(repo: string, commit: string, file: string): Promise<string | null> {
  const shown = await gitResult(repo, ['show', `${commit}:${file}`])
  return shown.ok ? shown.stdout : null
}

/** The path inside the repository, or null for a file outside it: a library's, say. */
export const insideRepo = (repo: string, path: string) => { const inside = relative(repo, path); return !inside || inside.startsWith('..') ? null : inside }

/** Where a line of one text is in another: the same words, nearest to where they were; else the same number. */
export function carryLine(line: number, from: string, to: string): number {
  const wanted = from.split('\n')[line - 1]?.trim()
  const lines = to.split('\n')
  const found = wanted ? lines.flatMap((text, index) => (text.trim() === wanted ? [index + 1] : [])) : []
  return found.sort((a, b) => Math.abs(a - line) - Math.abs(b - line))[0] ?? Math.min(line, lines.length)
}
