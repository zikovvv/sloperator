import { existsSync, readFileSync } from 'node:fs'
import { writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'
import { listPullRequests, pullRequestDetails, linearURL, type PullRequest } from './github.ts'

export interface PRListing {
  ok: true
  viewer: string | null
  prs: PullRequest[]
  fetchedAt: number
  /** Second tier still on its way: ask `/api/prs/details` for the rest. */
  pending: boolean
}
export type PRResult = PRListing | { ok: false; message: string }

interface Entry {
  viewer: string | null; prs: PullRequest[]; fetchedAt: number; detailed: boolean
  /** Per pull request, the `updatedAt` its second tier was read at: the same one means nothing to ask again. */
  known: Record<string, string>
  /** When every open one was last read again: a resolved conversation does not count as an update on GitHub. */
  sweptAt: number
}

/** Bumped whenever a cached row's shape changes; an older file is dropped rather than rendered. */
const CACHE_VERSION = 2

/** Older than this, a cached listing is served at once and refreshed behind it. */
export const FRESH_FOR = 2 * 60 * 1000
export const SWEEP_EVERY = 30 * 60 * 1000

/**
 * Pull request listings per project: served from memory (and disk, across restarts) the
 * moment they are asked for, refreshed in two tiers behind the answer.
 */
export class PRCache {
  private entries = new Map<string, Entry>()
  private inFlight = new Map<string, Promise<Entry>>()

  private file: string
  private linearWorkspace: () => string | null
  private learnedWorkspace: (workspace: string) => void

  constructor(file: string, linearWorkspace: () => string | null, learnedWorkspace: (workspace: string) => void) {
    this.file = file; this.linearWorkspace = linearWorkspace; this.learnedWorkspace = learnedWorkspace
    try {
      if (!existsSync(file)) return
      const stored = JSON.parse(readFileSync(file, 'utf8'))
      // A file from another shape is worth less than a cold start: rows are rendered unchecked.
      if (stored?.version === CACHE_VERSION) this.entries = new Map(Object.entries(stored.entries))
    } catch { /* an unreadable cache is only a slower first paint */ }
  }

  /** What is known now. A cold or stale cache starts a refresh; a cold one waits for its first tier. */
  async list(projectID: string, projectPath: string, refresh = false): Promise<PRResult> {
    const cached = this.entries.get(projectID)
    if (refresh) this.asked.add(projectID)
    const stale = !cached || refresh || Date.now() - cached.fetchedAt > FRESH_FOR || !cached.detailed
    if (stale && !this.inFlight.has(projectID)) {
      const run = this.refresh(projectID, projectPath)
      run.catch(() => {})   // the failure reaches whoever awaits the first tier; nobody else needs it twice
      this.inFlight.set(projectID, run)
    }
    // Whoever returns early leaves nobody awaiting the first tier; without this its rejection
    // would be unhandled and take the process down with it.
    this.firstTier.get(projectID)?.catch(() => {})
    if (cached && !refresh) return this.answer(projectID, cached)
    try {
      await this.firstTier.get(projectID)
    } catch (error) {
      return { ok: false, message: (error as Error).message }
    }
    return this.answer(projectID, this.entries.get(projectID)!)
  }

  private answer(projectID: string, { viewer, prs, fetchedAt }: Entry, pending = this.inFlight.has(projectID)): PRListing {
    return { ok: true, viewer, prs, fetchedAt, pending }
  }

  /** The listing once it is no older than `FRESH_FOR`, however long GitHub takes; null when it did not answer. */
  async fresh(projectID: string, projectPath: string, refresh = false): Promise<PRListing | null> {
    await this.list(projectID, projectPath, refresh)
    await this.inFlight.get(projectID)?.catch(() => {})
    const entry = this.entries.get(projectID)
    return entry && Date.now() - entry.fetchedAt <= FRESH_FOR ? this.answer(projectID, entry, false) : null
  }

  /** Waits for whatever refresh is running, then answers with everything known. */
  async details(projectID: string, projectPath: string): Promise<PRResult> {
    const running = this.inFlight.get(projectID)
    if (running) await running.catch(() => {})
    const entry = this.entries.get(projectID)
    if (entry) return this.answer(projectID, entry, false)
    return this.list(projectID, projectPath)
  }

  /** What is in memory right now, without asking GitHub for anything. */
  peek(projectID: string): PullRequest[] {
    return this.entries.get(projectID)?.prs ?? []
  }

  /** Keeps a listing warm without anyone waiting on it — only when it has actually gone stale. */
  warm(projectID: string, projectPath: string) {
    void this.list(projectID, projectPath)   // list() never rejects: failures are its answer
  }

  private firstTier = new Map<string, Promise<void>>()
  /** Projects whose Refresh was pressed and not answered in full yet; one pressed mid-way counts for the next time. */
  private asked = new Set<string>()

  private async refresh(projectID: string, projectPath: string): Promise<Entry> {
    let settle!: () => void; let fail!: (error: Error) => void
    this.firstTier.set(projectID, new Promise<void>((resolve, reject) => { settle = resolve; fail = reject }))
    try {
      const light = await listPullRequests(projectPath, this.linearWorkspace())
      if (!light.ok) throw new Error(light.message)
      const previous = this.entries.get(projectID)
      // Keep the last known second-tier data on each row until the new one lands.
      const carried = new Map((previous?.prs ?? []).map((pr) => [pr.number, pr]))
      const entry: Entry = {
        viewer: light.viewer, fetchedAt: Date.now(), detailed: false,
        known: Object.fromEntries(light.prs.flatMap(({ number }) => (previous?.known[number] ? [[number, previous.known[number]]] : []))),
        sweptAt: previous?.sweptAt ?? 0,
        prs: light.prs.map((pr) => {
          const old = carried.get(pr.number)
          if (!old) return pr
          // A link read in its text to another ticket than its title's stays; the title's own follows the workspace set now.
          const link = old.linearURL?.endsWith(`/${pr.linearKey}`) ? pr.linearURL ?? old.linearURL : old.linearURL ?? pr.linearURL
          return { ...pr, totals: old.totals, activity: old.activity, participants: old.participants, linearURL: link }
        }),
      }
      this.entries.set(projectID, entry)
      settle()
      const sweep = this.asked.delete(projectID) || Date.now() - entry.sweptAt >= SWEEP_EVERY
      const wanted = entry.prs.filter((pr) => entry.known[pr.number] !== pr.updatedAt || (sweep && (pr.state === 'open' || pr.state === 'draft')))
      if (light.viewer && wanted.length) {
        try {
          const { details, linearWorkspace } = await pullRequestDetails(projectPath, light.viewer, wanted.map((pr) => pr.number))
          for (const pr of wanted) entry.known[pr.number] = pr.updatedAt
          if (sweep) entry.sweptAt = entry.fetchedAt
          if (linearWorkspace && linearWorkspace !== this.linearWorkspace()) this.learnedWorkspace(linearWorkspace)
          const workspace = this.linearWorkspace()
          for (const pr of entry.prs) {
            const detail = details.get(pr.number)
            if (detail) { pr.totals = detail.totals; pr.activity = detail.activity; pr.participants = detail.participants }
            pr.linearURL = detail?.linearURL ?? (detail ? null : pr.linearURL) ?? linearURL(pr.linearKey, workspace)
          }
        } catch {
          // The first tier is still worth keeping. Marking it detailed anyway stops every later
          // read from seeing "stale" and starting another full refetch of a tier that is failing.
        }
        entry.detailed = true
      } else {
        entry.detailed = true
      }
      this.persist()
      return entry
    } catch (error) {
      fail(error as Error)
      throw error
    } finally {
      this.inFlight.delete(projectID)
      this.firstTier.delete(projectID)
    }
  }

  private persist() {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.tmp-${process.pid}`
      writeFileSync(temporary, JSON.stringify({ version: CACHE_VERSION, entries: Object.fromEntries(this.entries) }))
      renameSync(temporary, this.file)
    } catch { /* a cache that could not be written costs one cold load later */ }
  }
}
