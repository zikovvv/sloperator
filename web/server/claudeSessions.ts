import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { TranscriptItem } from '../shared/types.ts'
import { claudeProjectDir, claudeProjectsRoot as root } from './agents.ts'

/** A conversation Claude Code keeps on disk, whichever app or terminal ran it. */
export interface ClaudeSession { id: string; title: string | null; firstMessage: string | null; cwd: string | null; updatedAt: number; file: string }

const EDGE = 64 * 1024
const SCAN_LIMIT = 400

/** The start and the end of a file: enough for its first message and its latest name, never the whole of a long one. */
function edges(file: string, size: number): string {
  if (size <= EDGE * 2) return readFileSync(file, 'utf8')
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(EDGE), tail = Buffer.alloc(EDGE)
    readSync(fd, head, 0, EDGE, 0)
    readSync(fd, tail, 0, EDGE, size - EDGE)
    return `${head.toString('utf8')}\n${tail.toString('utf8')}`
  } finally { closeSync(fd) }
}

function describe(file: string): ClaudeSession {
  const stats = statSync(file)
  let title: string | null = null, firstMessage: string | null = null, cwd: string | null = null
  for (const line of edges(file, stats.size).split('\n')) {
    let record: any
    try { record = JSON.parse(line) } catch { continue }
    if (record.type === 'custom-title' && record.customTitle) title = record.customTitle
    else if (record.type === 'agent-name' && record.agentName && !title) title = record.agentName
    if (record.type === 'user' && !record.isSidechain) {
      cwd ??= record.cwd ?? null
      const content = record.message?.content
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.find((part: any) => part?.type === 'text')?.text : null
      if (!firstMessage && typeof text === 'string' && !text.startsWith('<')) firstMessage = text.slice(0, 200)
    }
  }
  return { id: basename(file, '.jsonl'), title, firstMessage, cwd, updatedAt: stats.mtimeMs, file }
}

/**
 * Claude Code's conversations, newest first, narrowed to those whose name, id or first message holds
 * the query, and to those held in one of the checkouts given, however old.
 */
export function listClaudeSessions(query?: string | null, checkouts?: string[]): ClaudeSession[] {
  if (!existsSync(root())) return []
  const held = checkouts && new Set(checkouts.map((path) => basename(claudeProjectDir(path))))
  const files = readdirSync(root(), { withFileTypes: true }).filter((entry) => entry.isDirectory() && (!held || held.has(entry.name)))
    .flatMap((dir) => readdirSync(join(root(), dir.name)).filter((name) => name.endsWith('.jsonl')).map((name) => join(root(), dir.name, name)))
    .map((file) => ({ file, at: statSync(file).mtimeMs })).sort((a, b) => b.at - a.at).slice(0, SCAN_LIMIT)
  // A conversation copied next to a session that resumes it is still one conversation: the newest file speaks for it.
  const seen = new Set<string>()
  const all = files.map(({ file }) => describe(file)).filter((session) => !seen.has(session.id) && !!seen.add(session.id))
  const wanted = query?.trim().toLowerCase()
  if (!wanted) return all
  const hits = all.filter((session) => session.id.startsWith(wanted) || session.title?.toLowerCase().includes(wanted) || session.firstMessage?.toLowerCase().includes(wanted))
  // A conversation named exactly that comes first: one that only mentions the name (the request itself, say) does not.
  const rank = (session: ClaudeSession) => (session.title?.toLowerCase() === wanted ? 0 : session.title?.toLowerCase().includes(wanted) ? 1 : 2)
  return hits.sort((a, b) => rank(a) - rank(b))
}

/** The one conversation a reference names: its id, the start of its id, or its exact name. */
export function findClaudeSession(reference: string): ClaudeSession {
  const wanted = reference.trim().toLowerCase()
  // A whole id is found wherever it is, also past the newest few hundred the list stops at.
  const held = /^[0-9a-f-]{36}$/.test(wanted) && existsSync(root())
    ? readdirSync(root()).map((dir) => join(root(), dir, `${wanted}.jsonl`)).filter((file) => existsSync(file)) : []
  if (held.length) return describe(held.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0])
  const all = listClaudeSessions()
  const exact = all.filter((session) => session.id === wanted || session.title?.toLowerCase() === wanted)
  const matches = exact.length ? exact : all.filter((session) => wanted.length >= 6 && session.id.startsWith(wanted))
  if (matches.length === 1) return matches[0]
  if (!matches.length) throw new Error(`No Claude Code session is called "${reference}". list_claude_sessions shows what there is.`)
  throw new Error(`"${reference}" names ${matches.length} Claude Code sessions: ${matches.map((session) => session.id.slice(0, 8)).join(', ')}. Use the id.`)
}

/** Puts a conversation where Claude Code looks for it when a session in this folder resumes it. */
export function placeForResume(session: ClaudeSession, worktreePath: string): void {
  const dir = claudeProjectDir(worktreePath)
  const target = join(dir, `${session.id}.jsonl`)
  if (target === session.file) return
  mkdirSync(dir, { recursive: true })
  copyFileSync(session.file, target)
}

/** A conversation as the chat shows one: what was said, and the tools with what they returned. */
export function transcriptOf(session: ClaudeSession, limit = 1500): TranscriptItem[] {
  const items: TranscriptItem[] = []
  const tools = new Map<string, TranscriptItem>()
  for (const line of readFileSync(session.file, 'utf8').split('\n')) {
    let record: any
    try { record = JSON.parse(line) } catch { continue }
    if (record.isSidechain || (record.type !== 'user' && record.type !== 'assistant')) continue
    const at = Date.parse(record.timestamp ?? '') || 0
    const content = record.message?.content
    const parts: any[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
    parts.forEach((part, index) => {
      const id = `${record.uuid ?? 'item'}-${index}`
      if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim() && !part.text.startsWith('<')) {
        items.push({ id, role: record.type === 'user' ? 'user' : 'assistant', text: part.text, timestamp: at, ...(record.type === 'assistant' ? { engine: 'claude' as const } : {}) })
      } else if (part?.type === 'tool_use') {
        const item: TranscriptItem = { id: part.id ?? id, role: 'tool', text: part.name, toolName: part.name, toolInput: part.input, engine: 'claude', timestamp: at }
        tools.set(part.id, item)
        items.push(item)
      } else if (part?.type === 'tool_result' && tools.has(part.tool_use_id)) {
        const output = Array.isArray(part.content) ? part.content.map((piece: any) => piece?.text ?? '').join('\n') : String(part.content ?? '')
        tools.get(part.tool_use_id)!.toolOutput = output.slice(0, 4000)
      }
    })
  }
  return items.slice(-limit)
}
