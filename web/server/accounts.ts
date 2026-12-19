// Several Claude logins side by side: each account is a CLAUDE_CONFIG_DIR of its own; its secrets stay in Claude's keychain item.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ClaudeAccount, Session } from '../shared/types.ts'
import { claudeProjectsRoot } from './agents.ts'
import type { AppState } from './state.ts'

/** The machine's own login, as an account id: a session pinned to it ignores the default. */
export const MACHINE = 'machine'

/** Shared from the person's own ~/.claude, so an account's sessions keep the same rules, skills and hooks. */
const SHARED = ['CLAUDE.md', 'settings.json', 'skills', 'agents', 'commands']

export function makeAccountDir(dir: string) {
  mkdirSync(dir, { recursive: true })
  const home = process.env.ORCHESTRATOR_CLAUDE_HOME ?? join(homedir(), '.claude')
  for (const name of SHARED) {
    const from = join(home, name), to = join(dir, name)
    if (existsSync(from) && !existsSync(to)) { try { symlinkSync(from, to) } catch { /* a copy it cannot make is left out */ } }
  }
}

/** The account a session runs on: its own pin, else its workspace's, else the default; null is the machine's login. */
export function accountOf(state: AppState, session: Pick<Session, 'accountID' | 'workspaceID'>): ClaudeAccount | null {
  const workspace = state.workspaces.find((entry) => entry.id === session.workspaceID)
  const id = session.accountID ?? workspace?.accountID ?? state.settings.defaultAccountID ?? MACHINE
  return state.settings.accounts.find((account) => account.id === id) ?? null
}

/** Who is signed in there, from Claude's own config file: no secret is read. */
export function whoIs(dir: string | null): { email: string | null; organization: string | null } {
  try {
    const seam = process.env.ORCHESTRATOR_CLAUDE_HOME
    const file = dir ? join(dir, '.claude.json') : seam ? join(seam, '.claude.json') : join(homedir(), '.claude.json')
    const account = JSON.parse(readFileSync(file, 'utf8')).oauthAccount ?? {}
    return { email: account.emailAddress ?? null, organization: account.organizationName ?? null }
  } catch {
    return { email: null, organization: null }
  }
}

/** Claude Code's keychain item for a config dir: the default one, or one suffixed by the dir's hash. */
export function keychainService(dir: string | null): string {
  return dir ? `Claude Code-credentials-${createHash('sha256').update(dir).digest('hex').slice(0, 8)}` : 'Claude Code-credentials'
}

const projectsOf = (dir: string | null) => (dir ? join(dir, 'projects') : claudeProjectsRoot())

/** A conversation is resumed from the account's own projects folder: copied there from wherever it was. */
export function carryConversation(state: AppState, conversationID: string, to: ClaudeAccount | null) {
  const file = `${conversationID}.jsonl`
  const find = (root: string) => {
    if (!existsSync(root)) return null
    for (const slug of readdirSync(root)) if (existsSync(join(root, slug, file))) return slug
    return null
  }
  const target = projectsOf(to?.dir ?? null)
  if (find(target)) return
  for (const root of [claudeProjectsRoot(), ...state.settings.accounts.map((account) => projectsOf(account.dir))]) {
    const slug = root === target ? null : find(root)
    if (!slug) continue
    mkdirSync(join(target, slug), { recursive: true })
    copyFileSync(join(root, slug, file), join(target, slug, file))
    return
  }
}
