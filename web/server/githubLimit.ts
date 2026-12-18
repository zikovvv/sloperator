import { limitText } from '../shared/githubLimit.ts'

/** GitHub counts every request of an account together, whoever sends it: 5,000 an hour over REST, and 5,000 points over GraphQL. */
export type GitHubQuota = 'core' | 'graphql'

const LIMITED = /API rate limit (already )?exceeded for user ID|secondary rate limit/i
/** When nobody can say when the limit ends, and for a burst that was too fast. */
export const HOLD_MS = 5 * 60_000

/** Which quota gh's words say is used up, as far as they tell: `gh api graphql` says it as REST does. Null when none. */
export function limitIn(text: string): GitHubQuota | null {
  return !LIMITED.test(text) ? null : /graphql/i.test(text) ? 'graphql' : 'core'
}

/** Which quota a gh command spends: `gh api PATH` and `gh run` are REST, the rest of what the app asks is GraphQL. */
export const quotaOf = (args: string[]): GitHubQuota => ((args[0] === 'api' && args[1] !== 'graphql') || args[0] === 'run' ? 'core' : 'graphql')


/** Knows until when each quota is used up, so nothing is asked, and nothing raw is shown, before it is back. */
export class GitHubLimit {
  private until: Record<GitHubQuota, number> = { core: 0, graphql: 0 }
  /**
   * `headers` makes one small request of a quota and gives the headers of the answer, refused or not. Not
   * `gh api rate_limit`: GitHub keeps more than one hourly count for a token and reports only one of them there,
   * which can look fine while another (Actions, `/user`) is used up and comes back at another time.
   */
  private headers: (quota: GitHubQuota) => Promise<string>
  constructor(headers: (quota: GitHubQuota) => Promise<string>) { this.headers = headers }

  heldUntil(quota: GitHubQuota): number | null {
    return this.until[quota] > Date.now() ? this.until[quota] : null
  }

  /** Throws the words a person can use while the quota is used up. */
  check(quota: GitHubQuota) {
    const until = this.heldUntil(quota)
    if (until) throw new Error(limitText(until))
  }

  /** When a quota some words say is used up comes back; null when they say nothing of the kind. */
  async backAt(quota: GitHubQuota, text: string): Promise<number | null> {
    if (!limitIn(text)) return null
    const held = this.heldUntil(quota)
    if (held) return held
    const headers = /secondary/i.test(text) ? '' : await this.headers(quota)
    const reset = /^x-ratelimit-remaining: *0\b/im.test(headers) ? Number(/^x-ratelimit-reset: *(\d+)/im.exec(headers)?.[1] ?? 0) * 1000 : 0
    return reset > Date.now() ? reset : Date.now() + HOLD_MS
  }

  /** The same, for a request of the app's own, which then asks no more of that quota before it is back. */
  async hold(quota: GitHubQuota, text: string) {
    this.until[quota] = await this.backAt(quota, text) ?? this.until[quota]
  }

  forget() { this.until = { core: 0, graphql: 0 } }
}
