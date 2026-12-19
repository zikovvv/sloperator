import type { EngineKind, PRResult, Session, TranscriptItem } from '../../shared/types.ts'
import type { Artifact, ArtifactRun, Workspace } from '../../shared/spaces.ts'

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json().catch(() => ({}))
  // A bare 500 with an empty body must still say something the toast can show.
  if (!response.ok) throw new Error((body as { error?: string }).error || response.statusText || `HTTP ${response.status}`)
  return body as T
}

const post = (url: string, data?: unknown) =>
  json<any>(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data ?? {}),
  })

/** A conversation Claude Code keeps on disk, as the app lists it. */
export interface ClaudeConversation { id: string; title: string | null; firstMessage: string | null; cwd: string | null; updatedAt: number; broughtIn?: boolean }

export interface PlanLimit {
  kind: string
  group: string
  label: string
  percent: number
  resetsAt: string | null
  isActive: boolean
}
export interface ExtraUsage {
  enabled: boolean
  usedUSD: number
  limitUSD: number
  percent: number
  disabledReason: string | null
}
export type PlanUsageResponse =
  | { plan: string; limits: PlanLimit[]; extra: ExtraUsage | null; fetchedAt: number }
  | { error: string }

export interface UsageBucket {
  messages: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  costUSD: number
}
export interface UsageReport {
  blocks: Array<UsageBucket & { start: number; end: number; isActive: boolean; byModel: Record<string, UsageBucket> }>
  today: UsageBucket
  last7: UsageBucket
  last30: UsageBucket
  byModel: Record<string, UsageBucket>
  daily: Array<UsageBucket & { date: string; byModel: Record<string, UsageBucket> }>
  byProject: Array<UsageBucket & { project: string }>
  pricing: Record<string, { input: number; cacheRead: number; cacheWrite: number; output: number }>
  scannedFiles: number
  sessions: Session[]
}

/** Per session with something going: its turn, what runs behind it, the tool it is on, its subagents. */
export type LiveMap = import('../../shared/types.ts').LiveMap
export interface TerminalInfo { id: string; worktreeID: string; title: string; pid: number }
export type TaskProcess = import('../../shared/types.ts').ActiveProcess
export interface AgentTask {
  sessionID: string
  title: string
  engine: string
  /** A turn is on. Off: only its background work is still running. */
  running: boolean
  worktree: string | null
  pid: number | null
  startedAt: number
  tools: import('../../shared/types.ts').ActiveTool[]
  background: import('../../shared/types.ts').BackgroundTask[]
  finished: import('../../shared/types.ts').FinishedTool[]
  processes: TaskProcess[]
}
export interface TasksResponse { tasks: AgentTask[]; terminals: TerminalInfo[] }

/** What a review reads; `target` is a branch or pull request read straight from git, and without it the checkout itself is. */
const reads = (target?: string) => {
  const at = (path: string) => encodeURIComponent(path) + (target ? `&at=${encodeURIComponent(target)}` : '')
  const of = target ? { at: target } : {}
  return {
    diffFile: (path: string, scope: string, base: string | null | undefined, file: string, sha?: string) =>
      json<{ before: string | null; after: string | null }>(
        `/api/diff/file?path=${at(path)}&scope=${scope}&file=${encodeURIComponent(file)}` +
        (base ? `&base=${encodeURIComponent(base)}` : '') + (sha ? `&sha=${sha}` : '')),
    diff: (path: string, scope: string, base?: string | null, context = 3, sha?: string, fresh?: boolean) =>
      json<{ files: any[]; base?: string | null; turn?: { sessionID: string; endedAt: number } | null; of?: { branch: string; title: string | null } }>(
        `/api/diff?path=${at(path)}&scope=${scope}&context=${context}` +
        (base ? `&base=${encodeURIComponent(base)}` : '') + (sha ? `&sha=${sha}` : '') + (fresh ? '&fresh=1' : '')),
    commits: (path: string, base?: string | null) =>
      json<{ commits: any[] }>(
        `/api/commits?path=${at(path)}` + (base ? `&base=${encodeURIComponent(base)}` : '')),
    file: (path: string) => json<{ text: string }>(`/api/file?path=${at(path)}`),
    tree: (path: string, scope: string, base?: string | null, sha?: string) =>
      json<{ files: Array<{ path: string; status: string | null; added: number; removed: number }> }>(
        `/api/tree?path=${at(path)}&scope=${scope}` +
        (base ? `&base=${encodeURIComponent(base)}` : '') + (sha ? `&sha=${sha}` : '')),
    /** `onlyHere`: the uses in this file alone, for what is painted as the cursor moves. */
    references: (workspace: string, path: string, line: number, character: number, onlyHere?: boolean) =>
      json<{ locations: Array<{ path: string; line: number; character: number }>; error: string | null }>(
        '/api/lsp/references', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ workspace, path, line, character, ...of, ...(onlyHere && { onlyHere }) }) }),
    definition: (workspace: string, path: string, line: number, character: number) =>
      post('/api/lsp/definition', { workspace, path, line, character, ...of }) as
        Promise<{ locations: Array<{ path: string; line: number; character: number }>; error: string | null }>,
    hover: (workspace: string, path: string, line: number, character: number) =>
      post('/api/lsp/hover', { workspace, path, line, character, ...of }) as
        Promise<{ text: string | null; error: string | null }>,
  }
}

import { PAGE } from './page.ts'

export const api = {
  ...reads(),
  send: (sessionID: string, text: string, comments?: unknown[]) =>
    post(`/api/session/${sessionID}/send`, { text, comments }),
  stop: (sessionID: string) => post(`/api/session/${sessionID}/stop`),
  board: (projectID: string) => json<import('../../shared/board.ts').Board>(`/api/project/${projectID}/board`),
  changeBoard: (projectID: string, change: Record<string, unknown>) =>
    json<{ board: import('../../shared/board.ts').Board; id?: string }>(`/api/project/${projectID}/board`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) }),
  live: (projectID: string) => json<LiveMap>(`/api/project/${projectID}/live`),
  // ---- Spaces ----
  spaces: (projectID: string) => json<{ workspaces: Workspace[]; artifacts: Artifact[] }>(`/api/project/${projectID}/spaces`),
  since: (workspaceID: string, at: number) => json<{ items: import('../../shared/brief.ts').SinceItem[] }>(`/api/workspace/${workspaceID}/since?t=${at}`),
  allWorkspaces: () => json<{ workspaces: Workspace[] }>('/api/workspaces'),
  createWorkspace: (projectID: string, title?: string) => post(`/api/project/${projectID}/workspace`, { title }) as Promise<{ workspace: Workspace }>,
  patchWorkspace: (id: string, patch: { title?: string; color?: string; archived?: boolean }) =>
    json<{ workspace: Workspace }>(`/api/workspace/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }),
  deleteWorkspace: (id: string) => json(`/api/workspace/${id}`, { method: 'DELETE' }),
  workspaceOp: (id: string, change: Record<string, unknown>) => post(`/api/workspace/${id}/op`, change) as Promise<{ workspace: Workspace }>,
  askWorkspace: (id: string, text: string, screenID?: string, place = true) => post(`/api/workspace/${id}/ask`, { text, screenID, place }) as Promise<{ sessionID: string }>,
  /** retry: the window's last ask again, after its turn failed. */
  answer: (id: string, body: { text?: string; retry?: boolean; reroute?: string; shot?: string; quote?: string; artifactID?: string; screenID?: string; x?: number; y?: number }) => post(`/api/workspace/${id}/answer`, body) as Promise<{ artifact: Artifact; sessionID: string }>,
  workspaceManager: (id: string, fresh: boolean, screenID?: string) => post(`/api/workspace/${id}/manager`, { fresh, screenID }) as Promise<{ session: Session; workspace: Workspace }>,
  workspaceSession: (id: string, body: Record<string, unknown>) => post(`/api/workspace/${id}/session`, body) as Promise<{ session: Session; cardID: string | null; workspace: Workspace }>,
  projectActivity: (projectID: string) => json<{ sessions: Record<string, { at: number | null; messages: number; last: string | null }> }>(`/api/project/${projectID}/activity`),
  adoptSession: (id: string, sessionID: string) => post(`/api/workspace/${id}/adopt`, { sessionID }),
  importConversations: (id: string, conversations: string[]) => post(`/api/workspace/${id}/import`, { conversations }) as Promise<{ sessions: Session[] }>,
  claudeSessions: (projectID: string) => json<{ sessions: ClaudeConversation[] }>(`/api/claude-sessions?project=${projectID}`),
  /** The app-wide manager's session, made the first time. */
  globalManager: () => post('/api/manager') as Promise<Session>,
  stopWorkspace: (id: string) => post(`/api/workspace/${id}/stop`) as Promise<{ stopped: string[] }>,
  createArtifact: (workspaceID: string, body: Record<string, unknown>) => post(`/api/workspace/${workspaceID}/artifact`, body) as Promise<{ artifact: Artifact; workspace: Workspace }>,
  artifact: (id: string) => json<{ artifact: Artifact; refreshing: boolean }>(`/api/artifact/${id}`),
  runArtifact: (id: string) => post(`/api/artifact/${id}/run`) as Promise<{ artifact: Artifact; asked?: boolean }>,
  patchArtifact: (id: string, patch: Record<string, unknown>) =>
    json<{ artifact: Artifact }>(`/api/artifact/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }),
  deleteArtifact: (id: string) => json(`/api/artifact/${id}`, { method: 'DELETE' }),
  tryArtifact: (workspaceID: string, command: string, worktreeID: string | null) => post('/api/artifact-try', { workspaceID, command, worktreeID }) as Promise<{ run: ArtifactRun }>,
  /** Ends the agent process and whatever it still runs in the background; the next message resumes the thread. */
  retire: (sessionID: string) => post(`/api/session/${sessionID}/retire`),
  nameSession: (sessionID: string) =>
    json<{ ok: boolean; title: string }>(`/api/session/${sessionID}/name`, { method: 'POST' }),
  patchSession: (sessionID: string, patch: Partial<Session>) =>
    json(`/api/session/${sessionID}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  /** Asks beside a session: the answer comes in a session of its own. */
  deleteSession: (sessionID: string) => json(`/api/session/${sessionID}`, { method: 'DELETE' }),
  newSession: (worktreeID: string) => post(`/api/worktree/${worktreeID}/session`),

  addProject: (path: string) => post('/api/project', { path }),
  folders: (path?: string) =>
    json<import('../../shared/types.ts').FolderListing>(`/api/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  deleteProject: (id: string) => json(`/api/project/${id}`, { method: 'DELETE' }),

  newWorktree: (projectID: string, options: Record<string, unknown> = {}) =>
    post(`/api/project/${projectID}/worktree`, options),
  patchWorktree: (id: string, patch: Record<string, unknown>) =>
    json(`/api/worktree/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  newStack: (projectID: string) => post(`/api/project/${projectID}/stack`) as Promise<{ session: { id: string } }>,
  addLayer: (stackID: string) => post(`/api/stack/${stackID}/layer`) as Promise<{ session: { id: string } }>,
  renameStack: (id: string, name: string) =>
    json(`/api/stack/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }),
  dissolveStack: (id: string) => json(`/api/stack/${id}`, { method: 'DELETE' }),
  removeLayer: (stackID: string, worktreeID: string) => json(`/api/stack/${stackID}/layer/${worktreeID}`, { method: 'DELETE' }),
  updateStack: (id: string) => post(`/api/stack/${id}/update`) as Promise<{ results: import('../../shared/types.ts').LayerResult[] }>,
  openStackPRs: (id: string) => post(`/api/stack/${id}/prs`) as Promise<{ results: import('../../shared/types.ts').LayerResult[] }>,
  landStack: (id: string) => post(`/api/stack/${id}/land`) as Promise<{ results: import('../../shared/types.ts').LayerResult[] }>,
  deleteWorktree: (id: string, keepOnDisk = false) =>
    json(`/api/worktree/${id}${keepOnDisk ? '?keepOnDisk=1' : ''}`, { method: 'DELETE' }),
  addGroup: (projectID: string, name: string) => post(`/api/project/${projectID}/group`, { name }),
  removeGroup: (projectID: string, name: string) =>
    json(`/api/project/${projectID}/group/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  moveWorktree: (id: string, group: string | null) => post(`/api/worktree/${id}/move`, { group }),
  reorderGroups: (projectID: string, order: string[]) =>
    json(`/api/project/${projectID}/groups`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order }),
    }),

  worktreeInfo: (id: string) =>
    json<{ liveBranch: string | null; changedFiles: number; branchesInUse: string[] }>(
      `/api/worktree/${id}/info`),

  branches: (path: string) =>
    json<{ branches: string[]; defaultBranch: string }>(
      `/api/branches?path=${encodeURIComponent(path)}`),

  skills: () => json<{ skills: any[] }>('/api/skills'),
  infra: (category: string) => json<{ items: any[] }>(`/api/infra?category=${category}`),
  infraFile: (path: string) =>
    json<{ text: string; modified: number }>(`/api/infra/file?path=${encodeURIComponent(path)}`),
  saveInfraFile: (path: string, text: string, modified?: number) =>
    json<{ modified: number }>('/api/infra/file', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, text, modified }),
    }),

  usage: (engine: EngineKind) => json<UsageReport>(`/api/usage?engine=${engine}`),
  planUsage: (engine: EngineKind) => json<PlanUsageResponse>(`/api/plan-usage?engine=${engine}`),
  prs: (projectID: string, refresh = false) =>
    json<PRResult>(`/api/prs?project=${projectID}${refresh ? '&refresh=1' : ''}`),
  prDetails: (projectID: string) => json<PRResult>(`/api/prs/details?project=${projectID}`),
  prComments: (projectID: string) => json<any>(`/api/github/comments?project=${projectID}`),
  retry: (sessionID: string) => post(`/api/session/${sessionID}/retry`, {}),
  switchBranch: (worktreeID: string, body: { rename?: string; branch?: string; base?: string }) =>
    post(`/api/worktree/${worktreeID}/branch`, body),
  renameGroup: (projectID: string, name: string, next: string) =>
    json(`/api/project/${projectID}/group/${encodeURIComponent(name)}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: next }),
    }),
  prWorktree: (projectID: string, prNumber: number, branch: string) =>
    post('/api/pr/worktree', { projectID, prNumber, branch }),
  reviewPR: (projectID: string, prNumber: number, title: string) =>
    post('/api/pr/review', { projectID, prNumber, title }),
  autofixPR: (projectID: string, prNumber: number, title: string) =>
    post('/api/pr/autofix', { projectID, prNumber, title }),

  lspStatus: (path: string) =>
    json<{ supported: boolean; installed: boolean; command: string | null }>(
      `/api/lsp/status?path=${encodeURIComponent(path)}`),
  /** Every file in a worktree with the diff numbers of the changed ones. */
  activity: (id: string) => json<import('../../shared/types.ts').SessionActivity>(`/api/session/${id}/activity`),
  askAgain: (id: string) => post(`/api/permission/${id}/again`),
  answerPermission: (id: string, decision: { behavior: 'allow' | 'deny'; always?: boolean; answers?: Record<string, string | string[]>; message?: string }) =>
    json<{ ok: boolean }>(`/api/permission/${id}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(decision),
    }),
  conversations: (path: string, branch: string) =>
    json<import('../../shared/types.ts').PRConversationResult>(
      `/api/pr/conversations?path=${encodeURIComponent(path)}&branch=${encodeURIComponent(branch)}`),
  postLineComment: (payload: { path: string; prNumber: number; commitSHA: string; file: string; line: number; body: string }) =>
    json<{ ok: boolean; url?: string; message?: string }>('/api/pr/comment', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }),
  /** A URL the browser can put in an <img>: the file's bytes as they are. */
  rawFileURL: (path: string) => `/api/file/raw?path=${encodeURIComponent(path)}`,

  settings: () => json<any>('/api/settings'),
  models: () => json<import('../../shared/models.ts').ModelCatalog>('/api/models'),
  saveSettings: (patch: Record<string, unknown>) =>
    json<any>('/api/settings', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch),
    }),

  tasks: () => json<TasksResponse>('/api/tasks'),
  killProcess: (pid: number) => json(`/api/tasks/process/${pid}`, { method: 'DELETE' }),
  terminals: (worktreeID: string) => json<{ terminals: TerminalInfo[] }>(`/api/worktree/${worktreeID}/terminals`),
  accounts: () => json<AccountsReply>('/api/accounts'),
  addAccount: (name: string) => post('/api/accounts', { name }) as Promise<AccountView>,
  renameAccount: (id: string, name: string) => json(`/api/accounts/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }),
  removeAccount: (id: string) => json(`/api/accounts/${id}`, { method: 'DELETE' }),
  signInAccount: (id: string) => post(`/api/accounts/${id}/sign-in`) as Promise<{ worktreeID: string; terminalID: string }>,
  accountUsage: (id: string) => json<any>(`/api/accounts/${id}/usage`),
  moveToAccount: (id: string, sessionIDs?: string[]) => post(`/api/accounts/${id}/move`, sessionIDs ? { sessionIDs } : {}) as Promise<{ moved: string[] }>,
  openTerminal: (worktreeID: string, options: { ifNone?: boolean; login?: 'claude' | 'codex'; account?: string } = {}) =>
    post(`/api/worktree/${worktreeID}/terminals`, options) as Promise<TerminalInfo>,
  /** The last messages only, for a small window. */
  transcriptEnd: (id: string, tail = 12) => json<TranscriptItem[]>(`/api/transcript/${id}?tail=${tail}`),
  closeTerminal: (id: string) => json(`/api/terminal/${id}`, { method: 'DELETE' }),
  /** The screen of a workspace the person has in front of them. */
  lookingAt: (workspaceID: string, screenID: string) => post(`/api/workspace/${workspaceID}/looking`, { screenID }),
  /** The ones named were seen; with none named, all of them. */
  readNotices: (ids?: string[]) => post('/api/notices/read', { ids }),
  /** A file as it is now; without its text when it is still the `version` known here. */
  fileNow: (path: string, version?: string) =>
    json<{ version: string; text?: string }>(`/api/file?path=${encodeURIComponent(path)}${version ? `&since=${version}` : ''}`),
  attention: (sessionID: string | null, focused: boolean) =>
    post('/api/attention', { page: PAGE, sessionID, focused }),
  draft: (sessionID: string) => json<{ text: string }>(`/api/session/${sessionID}/draft`),
  /** `leaving`: the page is going away, and the request must outlive it. */
  saveDraft: (sessionID: string, text: string, leaving = false) =>
    json(`/api/session/${sessionID}/draft`, {
      ...(leaving ? { keepalive: true } : {}), method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }),
    }),

  voiceStatus: () => json<{ available: boolean; hint: string | null }>('/api/voice/status'),
  transcribe: async (blob: Blob) => {
    const response = await fetch('/api/voice/transcribe', {
      method: 'POST', headers: { 'content-type': blob.type || 'audio/webm' }, body: blob,
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error ?? 'Transcription failed')
    return body.text as string
  },
}

export const readingAt = reads

/** A Claude login as the app shows it: who is signed in there and how many sessions run on it. */
export interface AccountView { id: string; name: string; email: string | null; organization: string | null; sessions: number }
export interface AccountsReply { accounts: AccountView[]; defaultAccountID: string; limited: string[] }
