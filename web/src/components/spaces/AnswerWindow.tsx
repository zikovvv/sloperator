import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { thinking } from '../../../shared/answers.ts'
import type { Artifact } from '../../../shared/spaces.ts'
import { diffAnswer } from '../../lib/answerDiff.ts'
import { api } from '../../lib/api.ts'
import { reportError } from '../../lib/toast.ts'

const SEEN = 'orchestrator.answerSeen'
const seenOf = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '{}') ?? {} } catch { return {} } }
/** How many versions of a window the person has had on screen. */
export const seenVersions = (id: string): number | undefined => seenOf()[id]
export const markSeen = (id: string, count: number) => localStorage.setItem(SEEN, JSON.stringify({ ...seenOf(), [id]: count }))

const escape = (text: string) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
const waiting = (ask: string) => `<p style="color:#5b6661">Thinking about: ${escape(ask)}</p>`

/** A text box for an ask: Enter sends, Shift+Enter is a new line, Esc lets it go. */
export function AskField({ placeholder, onSend, onCancel, autoFocus }: { placeholder: string; onSend: (text: string) => Promise<unknown>; onCancel?: () => void; autoFocus?: boolean }) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && onCancel) { event.preventDefault(); event.stopPropagation(); onCancel(); return }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    void onSend(text.trim()).then(() => setText(''), reportError).finally(() => setSending(false))
  }
  return <textarea className="answer-field" rows={1} placeholder={placeholder} value={text} autoFocus={autoFocus} disabled={sending}
                   onChange={(event) => setText(event.target.value)} onKeyDown={onKey} />
}

/** An ask's box where the person double-clicked: Enter turns it into the answer window. */
export function AskBox({ x, y, onSend, onClose }: { x: number; y: number; onSend: (text: string) => Promise<unknown>; onClose: () => void }) {
  return (
    <div className="ask-box" style={{ left: x, top: y }} data-testid="ask-box" role="dialog" aria-label="Ask">
      <AskField placeholder="Ask anything… Enter sends, ⇧Enter a new line" autoFocus onCancel={onClose} onSend={(text) => onSend(text).then(onClose)} />
    </div>)
}

/** An answer as a page edited in place: what changed since last seen is marked, [ and ] step through its versions, Esc archives it. */
export function AnswerWindow({ artifact, onArchive }: { artifact: Artifact; onArchive: () => void }) {
  const versions = artifact.versions ?? []
  const count = versions.length
  const [shown, setShown] = useState<number | null>(null)   // null: the latest
  // What the person had seen when they came: the diff is against that until they ask again.
  const base = useRef(seenVersions(artifact.id) ?? count)
  useEffect(() => { markSeen(artifact.id, count) }, [artifact.id, count])
  const at = shown ?? count - 1
  const from = shown === null ? (base.current > 0 && base.current < count ? base.current - 1 : null) : at > 0 ? at - 1 : null
  const html = useMemo(() => (count ? diffAnswer(from === null ? null : versions[from].content, versions[at].content) : diffAnswer(null, waiting(artifact.asks?.at(-1)?.text ?? ''))),
    [versions, count, from, at, artifact.asks])
  const step = (by: number) => {
    const next = Math.min(count - 1, Math.max(0, at + by))
    setShown(next === count - 1 ? null : next)
  }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('textarea')) return
    if (event.key === '[' || event.key === ']') { event.preventDefault(); step(event.key === ']' ? 1 : -1) }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onArchive() }
  }
  const busy = thinking(artifact)
  return (
    <div className="answer" tabIndex={-1} onKeyDown={onKey} data-testid="answer-window">
      <div className="spaces-artifact-bar">
        <span className={`h-1.5 w-1.5 rounded-full ${busy ? 'dot-running bg-accent' : 'bg-ok'}`} />
        <span className="answer-route" title="Where the last ask went">{busy ? 'thinking…' : artifact.route ?? 'new window'}</span>
        <span className="ml-auto text-ink-500">{count ? `v${at + 1} of ${count}${shown === null ? '' : ' · older'}` : 'no answer yet'}</span>
        <button className="chip-button" aria-label="Older version" title="Older version ([)" disabled={at <= 0} onClick={() => step(-1)}>[</button>
        <button className="chip-button" aria-label="Newer version" title="Newer version (])" disabled={shown === null} onClick={() => step(1)}>]</button>
        <button className="chip-button" title="Put it in the archive (Esc); Artifacts brings it back" onClick={onArchive}>Archive</button>
      </div>
      <iframe className="min-h-0 flex-1 bg-[#fff]" title="Answer" sandbox="allow-scripts" srcDoc={html} data-kind="html" />
      <AskField placeholder="Ask about this… Enter sends" onSend={(text) => {
        base.current = count
        setShown(null)
        return api.answer(artifact.workspaceID, { text, artifactID: artifact.id })
      }} />
    </div>)
}
