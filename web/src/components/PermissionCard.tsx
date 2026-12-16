import { useState } from 'react'
import { approvalRule, toolLabel } from '../../shared/approvals.ts'
import type { PermissionRequest, TranscriptItem } from '../../shared/types.ts'
import { api } from '../lib/api.ts'
import { reportError } from '../lib/toast.ts'
import { CodeBlock } from './Markdown.tsx'

/**
 * What Claude is waiting on: permission for a tool call, or answers to the questions it asked.
 * The card is the answering mechanism — nothing else can unblock a print-mode turn.
 */
export function PermissionCard({ item }: { item: TranscriptItem }) {
  const request = item.permission!
  return (
    <div id={`permission-${request.id}`} data-testid="permission-card"
         className={`rounded-lg border px-3 py-2 text-[12px] ${request.status === 'pending' ? 'border-accent bg-accent/10' : request.status === 'expired' && !request.retried ? 'border-accent/40 bg-ink-900' : 'border-ink-800 bg-ink-900/60'}`}>
      {request.toolName === 'AskUserQuestion'
        ? <QuestionCard request={request} />
        : <ApprovalCard request={request} asker={item.engine === 'codex' ? 'Codex' : 'Claude'} />}
    </div>
  )
}

interface Question { question: string; header?: string; options: Array<{ label: string; description?: string }>; multiSelect?: boolean }
const OTHER = '__other__'

function QuestionCard({ request }: { request: PermissionRequest }) {
  const questions: Question[] = (request.input as { questions?: Question[] } | null)?.questions ?? []
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const toggle = (question: Question, label: string) => setPicked((current) => {
    const chosen = current[question.question] ?? []
    if (!question.multiSelect) return { ...current, [question.question]: [label] }
    return { ...current, [question.question]: chosen.includes(label) ? chosen.filter((entry) => entry !== label) : [...chosen, label] }
  })
  const answerOf = (question: Question): string | string[] | null => {
    const chosen = picked[question.question] ?? []
    const labels = chosen.map((label) => (label === OTHER ? other[question.question]?.trim() ?? '' : label)).filter(Boolean)
    if (!labels.length) return null
    return question.multiSelect ? labels : labels[0]
  }
  const complete = questions.every((question) => answerOf(question) !== null)

  const send = (decision: Parameters<typeof api.answerPermission>[1]) => {
    setBusy(true)
    void api.answerPermission(request.id, decision).catch(reportError).finally(() => setBusy(false))
  }
  const submit = () => {
    const answers: Record<string, string | string[]> = {}
    for (const question of questions) answers[question.question] = answerOf(question)!
    send({ behavior: 'allow', answers })
  }

  if (request.status !== 'pending') {
    return (
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wide text-ink-500">Claude asked</div>
        {questions.map((question) => (
          <div key={question.question} className="mb-1">
            <div className="text-ink-300">{question.question}</div>
            <div className="text-ink-100">
              {request.status === 'allowed'
                ? `→ ${([] as string[]).concat(request.answers?.[question.question] ?? []).join(', ') || '—'}`
                : request.status === 'denied' ? `Declined${request.message ? `: ${request.message}` : ''}`
                : ''}
            </div>
          </div>))}
        {request.status === 'expired' && <Unanswered request={request} />}
      </div>
    )
  }
  return (
    <div>
      <div className="mb-1 text-[10px] uppercase tracking-wide text-accent">Claude is asking you</div>
      {questions.map((question) => (
        <fieldset key={question.question} className="mb-2" aria-label={question.header ?? question.question}>
          <legend className="mb-1 text-ink-100">{question.question}</legend>
          <div className="flex flex-wrap gap-1.5">
            {question.options.map((option) => {
              const on = (picked[question.question] ?? []).includes(option.label)
              return (
                <button key={option.label} type="button" aria-pressed={on} title={option.description}
                        className={`chip-button ${on ? 'bg-accent/30 text-ink-100 ring-accent/60' : ''}`}
                        onClick={() => toggle(question, option.label)}>{option.label}</button>)
            })}
            <button type="button" aria-pressed={(picked[question.question] ?? []).includes(OTHER)}
                    className={`chip-button ${(picked[question.question] ?? []).includes(OTHER) ? 'bg-accent/30 text-ink-100' : ''}`}
                    onClick={() => toggle(question, OTHER)}>Other…</button>
          </div>
          {(picked[question.question] ?? []).includes(OTHER) && (
            <input className="field mt-1" aria-label={`Your answer to: ${question.question}`} placeholder="Type your own answer"
                   value={other[question.question] ?? ''}
                   onChange={(event) => setOther((current) => ({ ...current, [question.question]: event.target.value }))} />)}
          {question.multiSelect && <div className="mt-0.5 text-[10px] text-ink-500">Pick any that apply.</div>}
        </fieldset>))}
      <div className="flex items-center gap-2">
        <button className="btn-primary" disabled={!complete || busy} onClick={submit}>Answer</button>
        <button className="btn-quiet" disabled={busy}
                onClick={() => send({ behavior: 'deny', message: 'The user declined to answer.' })}>Decline</button>
      </div>
    </div>
  )
}

/** One line that says what the tool would do, and the full input behind it. */
export function describeInput(toolName: string, input: unknown): { headline: string; body: { text: string; language: string | null } | null } {
  const record = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (key: string) => (typeof record[key] === 'string' ? (record[key] as string) : '')
  const json = () => ({ text: JSON.stringify(record, null, 2), language: 'json' })
  switch (toolName) {
    case 'Bash': case 'shell':
      return { headline: str('description') || str('command').split('\n')[0], body: { text: str('command'), language: 'shell' } }
    case 'Read':
      return { headline: `${str('file_path')}${record.offset ? `:${record.offset}` : ''}${record.limit ? ` (+${record.limit} lines)` : ''}`, body: null }
    case 'Edit': case 'edit':
      return { headline: str('file_path'), body: { text: `--- old\n${str('old_string')}\n+++ new\n${str('new_string')}`, language: 'diff' } }
    case 'Write':
      return { headline: str('file_path'), body: { text: str('content'), language: null } }
    case 'Glob': case 'Grep':
      return { headline: `${str('pattern')}${str('path') ? ` in ${str('path')}` : ''}`, body: null }
    case 'Agent': case 'Task':
      return { headline: str('description') || 'subagent', body: { text: str('prompt'), language: 'markdown' } }
    case 'TodoWrite': {
      const todos = Array.isArray(record.todos) ? record.todos as Array<{ content?: string; status?: string }> : []
      return { headline: `${todos.length} todo${todos.length === 1 ? '' : 's'}`,
               body: { text: todos.map((todo) => `${todo.status === 'completed' ? '☑' : todo.status === 'in_progress' ? '◐' : '☐'} ${todo.content ?? ''}`).join('\n'), language: null } }
    }
    case 'WebFetch': return { headline: str('url'), body: str('prompt') ? { text: str('prompt'), language: null } : null }
    case 'WebSearch': return { headline: str('query'), body: null }
    case 'Skill': return { headline: `/${str('skill')}${str('args') ? ` ${str('args')}` : ''}`, body: null }
    case 'ToolSearch': return { headline: str('query'), body: null }
    case 'AskUserQuestion': {
      const questions = Array.isArray(record.questions) ? record.questions as Array<{ question?: string }> : []
      return { headline: questions.map((question) => question.question).filter(Boolean).join(' · '), body: json() }
    }
    default: {
      const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(toolName)
      return { headline: mcp ? `${mcp[1]} · ${mcp[2]}` : Object.values(record).find((value) => typeof value === 'string') as string ?? '', body: json() }
    }
  }
}

/** Arguments as a person reads them: each by its name, whole and wrapped. */
function Arguments({ input }: { input: unknown }) {
  const fields = Object.entries((input && typeof input === 'object' ? input : {}) as Record<string, unknown>)
  return (
    <dl className="max-h-80 space-y-1.5 overflow-y-auto rounded-md border border-ink-800 bg-ink-950/60 p-2.5">
      {fields.map(([name, value]) => (
        <div key={name}>
          <dt className="text-[11px] text-ink-300">{name.replaceAll('_', ' ')}</dt>
          <dd className="whitespace-pre-wrap text-ink-100 [overflow-wrap:anywhere]">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</dd>
        </div>))}
    </dl>)
}

/** Allow, Always and Deny, wherever a request shows. */
export function ApprovalButtons({ request, asker }: { request: PermissionRequest; asker: string }) {
  const [reason, setReason] = useState('')
  const [denying, setDenying] = useState(false)
  const [busy, setBusy] = useState(false)
  const send = (decision: Parameters<typeof api.answerPermission>[1]) => {
    setBusy(true)
    void api.answerPermission(request.id, decision).catch(reportError).finally(() => setBusy(false))
  }
  const deny = () => send({ behavior: 'deny', message: reason })
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn-primary" disabled={busy} onClick={() => send({ behavior: 'allow' })}>Allow</button>
      <button className="btn border border-accent/70 text-accent hover:bg-accent/15" disabled={busy} onClick={() => send({ behavior: 'allow', always: true })}
              title={`In this session, never ask again about: ${approvalRule(request.toolName, request.input)}. Until you change its access.`}>Always</button>
      {denying
        ? <>
            <input className="field flex-1" aria-label="Why not" placeholder={`Tell ${asker} why, or what to do instead`} autoFocus
                   value={reason} onChange={(event) => setReason(event.target.value)}
                   onKeyDown={(event) => { if (event.key === 'Enter') deny() }} />
            <button className="btn-danger" disabled={busy} onClick={deny}>Deny</button>
          </>
        : <button className="btn-quiet" disabled={busy} onClick={() => setDenying(true)}>Deny…</button>}
    </div>)
}

/** What became of a request nobody answered, and a way to have it made again. */
function Unanswered({ request }: { request: PermissionRequest }) {
  const [busy, setBusy] = useState(false)
  if (request.retried) return <span>Nobody answered before the turn ended. Asked again.</span>
  return (
    <span className="flex flex-wrap items-center gap-2">
      Nobody answered before the turn ended
      <button className="btn border border-accent/70 text-accent hover:bg-accent/15" disabled={busy}
              title={request.toolName === 'AskUserQuestion' ? 'Has it ask you again' : 'Allows it, and tells the agent to do it now'}
              onClick={() => { setBusy(true); void api.askAgain(request.id).catch((error) => { setBusy(false); reportError(error) }) }}>
        {request.toolName === 'AskUserQuestion' ? 'Ask me again' : 'Allow and run again'}
      </button>
    </span>)
}

function ApprovalCard({ request, asker }: { request: PermissionRequest; asker: string }) {
  const { headline, body } = describeInput(request.toolName, request.input)
  const pending = request.status === 'pending'
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-baseline gap-x-2">
        <span className={`text-[10px] uppercase tracking-wide ${pending ? 'text-accent' : 'text-ink-400'}`}>
          {pending ? `${asker} wants to run` : `${asker} asked to run`}
        </span>
        <span className="text-[12px] font-semibold text-ink-100" title={request.toolName}>{toolLabel(request.toolName)}</span>
        {headline && !request.toolName.startsWith('mcp__') && <span className="text-[11px] text-ink-300 [overflow-wrap:anywhere]">{headline}</span>}
      </div>
      {body && body.text && (body.language === 'json' ? <Arguments input={request.input} /> : <CodeBlock text={body.text} language={body.language} wrap />)}
      <div className="mt-2 text-[11px] text-ink-300">
        {pending ? <ApprovalButtons request={request} asker={asker} />
          : request.status === 'allowed' ? 'Allowed'
          : request.status === 'denied' ? `Denied${request.message ? ` — ${request.message}` : ''}`
          : <Unanswered request={request} />}
      </div>
    </div>
  )
}
