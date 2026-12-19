import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { answeredBy, failure, thinking } from '../../../shared/answers.ts'
import type { Artifact } from '../../../shared/spaces.ts'
import { diffAnswer } from '../../lib/answerDiff.ts'
import { api } from '../../lib/api.ts'
import { useStoredValue } from '../../lib/resizable.ts'
import { currentLook, useLook, type Look } from '../../lib/theme.ts'
import { reportError } from '../../lib/toast.ts'
import { ContextMenu, type MenuItem } from '../ContextMenu.tsx'

const SEEN = 'orchestrator.answerSeen'
const seenOf = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '{}') ?? {} } catch { return {} } }
/** How many versions of a window the person has had on screen. */
export const seenVersions = (id: string): number | undefined => seenOf()[id]
export const markSeen = (id: string, count: number) => localStorage.setItem(SEEN, JSON.stringify({ ...seenOf(), [id]: count }))
const LOOKED = 'orchestrator.answerLooked'
const lookedOf = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(LOOKED) ?? '{}') ?? {} } catch { return {} } }
/** How many versions of a window the person has clicked into: fewer than it has, and it glows. */
export const lookedVersions = (id: string): number | undefined => lookedOf()[id]
const markLooked = (id: string, count: number) => localStorage.setItem(LOOKED, JSON.stringify({ ...lookedOf(), [id]: count }))

/** The app's theme as the page's variables, so an answer looks like the window around it. */
export const themeOf = (look: Look) => `:root{${Object.entries(look.vars).map(([name, value]) => `${name}:${value}`).join(';')};`
  + `--ui-font:${document.documentElement.style.getPropertyValue('--ui-font') || 'system-ui,-apple-system,sans-serif'};color-scheme:${look.light ? 'light' : 'dark'}}`
/** How long a window waiting for its answer goes between looks of its own, in case the socket went quiet. */
export const POLL_MS = 2000
const latest = (artifact: Artifact) => Math.max(artifact.updatedAt, artifact.asks?.at(-1)?.at ?? 0, artifact.versions?.at(-1)?.at ?? 0, artifact.failed?.at ?? 0)

/** Inside the sandboxed page, which the app cannot read: it says what is selected, and hands the window's keys up. */
export const PAGE_SCRIPT = `
const look = () => setTimeout(() => {
  const picked = getSelection(), text = picked.toString().trim()
  if (!text) return parent.postMessage({ sloperator: 'select', text: '' }, '*')
  const range = picked.getRangeAt(0), at = range.getBoundingClientRect()
  // Below the end of the paragraph, not the selection, so the box never covers the words after it.
  const start = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement
  const block = start && start.closest('p,li,td,th,blockquote,pre,h1,h2,h3,h4,h5,h6,dd,figcaption')
  const end = block && block.contains(range.endContainer) ? Math.max(at.bottom, block.getBoundingClientRect().bottom) : at.bottom
  parent.postMessage({ sloperator: 'select', text, x: at.left, y: end }, '*')
})
document.addEventListener('mouseup', look)
document.addEventListener('dblclick', look)
document.addEventListener('keyup', (event) => { if (event.shiftKey) look() })
document.addEventListener('click', (event) => {
  const link = event.target.closest && event.target.closest('a[href^="#window:"]')
  if (link) { event.preventDefault(); parent.postMessage({ sloperator: 'window', id: link.getAttribute('href').slice(8) }, '*') }
})
document.addEventListener('pointerdown', () => parent.postMessage({ sloperator: 'touched' }, '*'), true)
// Our own menu, never the browser's: on the selection, else on the block under the pointer.
document.addEventListener('contextmenu', (event) => {
  event.preventDefault()
  const selected = getSelection().toString().trim()
  const block = event.target.closest && event.target.closest('p,li,td,th,h1,h2,h3,h4,pre,summary,blockquote,dd,dt')
  parent.postMessage({ sloperator: 'menu', x: event.clientX, y: event.clientY, text: selected || (block ? block.textContent.replace(/\\s+/g, ' ').trim() : '') }, '*')
})
document.addEventListener('keydown', (event) => {
  if (['[', ']', 'Escape', 'r', 'R', 'z', 'Z'].includes(event.key) && !event.altKey && !event.metaKey && !event.ctrlKey && !event.target.closest('input,textarea,[contenteditable]')) parent.postMessage({ sloperator: 'key', key: event.key }, '*')
  if ((event.key === 'n' || event.key === 'N') && !event.altKey && !event.metaKey && !event.ctrlKey && !event.target.closest('input,textarea,[contenteditable]')) go(event.shiftKey ? -1 : 1)
})
// What changed, down the right edge: a map of the page with green and red ticks, the part on screen as a box to drag.
const changes = () => [...document.querySelectorAll('.sl-new,.sl-gone')].filter((mark) => !mark.parentElement.closest('.sl-new,.sl-gone') && mark.getClientRects().length)
const topOf = (element) => element.getBoundingClientRect().top + scrollY
const go = (by) => {
  const now = scrollY + 40, marks = changes().map(topOf).sort((a, b) => a - b)
  const next = by > 0 ? marks.find((at) => at > now + 1) : marks.reverse().find((at) => at < now - 1)
  if (next !== undefined) scrollTo({ top: next - 30, behavior: 'smooth' })
}
const map = document.createElement('div'), pointer = document.createElement('button')
map.id = 'sl-map'; map.setAttribute('aria-label', 'Map of the page'); pointer.id = 'sl-next'
// The pointer goes to the nearest change off screen, the way it points.
pointer.addEventListener('click', () => {
  const up = pointer.hasAttribute('data-up'), boxes = changes().map((mark) => mark.getBoundingClientRect())
  const target = up ? boxes.filter((box) => box.bottom < 20).pop() : boxes.find((box) => box.top > innerHeight - 20)
  if (target) scrollTo({ top: target.top + scrollY - 30, behavior: 'smooth' })
})
const draw = () => {
  const height = document.documentElement.scrollHeight, scale = innerHeight / height, scrolls = height > innerHeight + 4
  document.documentElement.classList.toggle('sl-mapped', scrolls)
  map.hidden = !scrolls
  const marks = changes()
  const below = marks.filter((mark) => mark.getBoundingClientRect().top > innerHeight - 20).length
  const above = marks.filter((mark) => mark.getBoundingClientRect().bottom < 20).length
  pointer.hidden = !below && !above
  pointer.toggleAttribute('data-up', !below && above > 0)
  pointer.textContent = below ? '↓ ' + below + ' more below' : '↑ ' + above + ' above'
  if (!scrolls) return
  const bars = []
  for (const block of document.body.querySelectorAll('h1,h2,h3,h4,summary,p,li,tr,pre,svg,img,table')) {
    if (block.closest('#sl-map') || !block.getClientRects().length) continue
    const box = block.getBoundingClientRect(), bar = document.createElement('i')
    const folded = block.tagName === 'SUMMARY' && !block.parentElement.open
    bar.className = folded ? 'sl-fold' : /^(H\d|SUMMARY)$/.test(block.tagName) ? 'sl-h' : ''
    bar.style.cssText = 'top:' + (box.top + scrollY) * scale + 'px;height:' + Math.max(1, box.height * scale - 1) + 'px;width:' + Math.max(15, Math.min(100, block.textContent.length)) * .26 + 'px'
    bars.push(bar)
  }
  for (const mark of marks) {
    const tick = document.createElement('b')
    tick.className = mark.classList.contains('sl-gone') ? 'sl-tick-gone' : 'sl-tick-new'
    tick.style.top = topOf(mark) * scale + 'px'
    tick.title = mark.classList.contains('sl-gone') ? 'Removed' : 'New'
    tick.addEventListener('pointerdown', (event) => { event.stopPropagation(); scrollTo({ top: topOf(mark) - 30, behavior: 'smooth' }) })
    bars.push(tick)
  }
  const view = document.createElement('div')
  view.className = 'sl-view'
  view.style.cssText = 'top:' + scrollY * scale + 'px;height:' + innerHeight * scale + 'px'
  map.replaceChildren(...bars, view)
}
const drag = (event) => scrollTo({ top: event.clientY / innerHeight * document.documentElement.scrollHeight - innerHeight / 2 })
map.addEventListener('pointerdown', (event) => { drag(event); map.setPointerCapture(event.pointerId); map.onpointermove = drag })
map.addEventListener('pointerup', () => { map.onpointermove = null })
let queued = 0
const redraw = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; draw() }) }
addEventListener('scroll', redraw); addEventListener('resize', redraw); document.addEventListener('toggle', redraw, true)
addEventListener('load', () => { document.body.append(map, pointer); draw() })
addEventListener('message', (event) => {
  if (event.source === parent && event.data && event.data.sloperator === 'theme') document.getElementById('sl-theme').textContent = event.data.css
  if (event.source === parent && event.data && event.data.sloperator === 'fold') for (const fold of document.querySelectorAll('details:not(.sl-gone)')) fold.open = event.data.open
  if (event.source === parent && event.data && event.data.sloperator === 'show-change') { const first = changes()[0]; if (first) scrollTo({ top: topOf(first) - 30, behavior: 'smooth' }) }
})
addEventListener('load', () => parent.postMessage({ sloperator: 'size', w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }, '*'))`

export const QUOTE_TYPE = 'application/x-sloperator-quote'
/** A quote carried by drag: text another place can read, and our own type so a drop knows it is a quote. */
export function carryQuote(event: DragEvent, text: string) {
  event.dataTransfer.setData('text/plain', text)
  event.dataTransfer.setData(QUOTE_TYPE, text)
  event.dataTransfer.effectAllowed = 'copy'
}

/** A text box for an ask: Enter sends, ⌘Enter queues, Shift+Enter is a new line, Esc lets it go. */
export function AskField({ placeholder, onSend, onQueue, onCancel, autoFocus }: {
  placeholder: string; onSend: (text: string) => Promise<unknown>; onQueue?: (text: string) => void; onCancel?: () => void; autoFocus?: boolean
}) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && onCancel) { event.preventDefault(); event.stopPropagation(); onCancel(); return }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!text.trim() || sending) return
    if ((event.metaKey || event.ctrlKey) && onQueue) { onQueue(text.trim()); setText(''); return }
    setSending(true)
    void onSend(text.trim()).then(() => setText(''), reportError).finally(() => setSending(false))
  }
  return <textarea className="answer-field" rows={1} placeholder={placeholder} value={text} autoFocus={autoFocus} disabled={sending}
                   onChange={(event) => setText(event.target.value)} onKeyDown={onKey} />
}

/** An ask's box where the person double-clicked or dropped a quote: Enter turns it into the answer window. */
export function AskBox({ x, y, quote, shot, onSend, onClose }: { x: number; y: number; quote?: string; shot?: string; onSend: (text: string) => Promise<unknown>; onClose: () => void }) {
  return (
    <div className="ask-box" style={{ left: x, top: y }} data-testid="ask-box" role="dialog" aria-label="Ask">
      {quote && <blockquote className="answer-quote" title={quote}>{quote}</blockquote>}
      {shot && <img className="ask-shot" src={shot} alt="The region asked about" />}
      <AskField placeholder={quote || shot ? 'Ask about this… Enter makes a window' : 'Ask anything… Enter sends, ⇧Enter a new line'} autoFocus onCancel={onClose} onSend={(text) => onSend(text).then(onClose)} />
    </div>)
}

type Asked = { text: string; quote?: string }

/** Where the last ask can be sent again, by R. */
export const REROUTES = ['edited in place', 'new chapter', 'new window', 'sent to a sub-session']

const QUOTE_BOX = 300
/** Under the selection, kept inside the window. */
function quoteBoxAt(picked: { x: number; y: number }, frame: HTMLIFrameElement) {
  const room = frame.parentElement!.clientWidth
  const width = Math.min(QUOTE_BOX, room - 8)
  return { width, left: Math.max(4, Math.min(picked.x + frame.offsetLeft, room - width - 4)), top: picked.y + frame.offsetTop + 6 }
}

/** An answer as a page edited in place: what changed since last seen is marked, [ and ] step through its versions, Esc archives it. */
export function AnswerWindow({ artifact: given, onArchive, onGrow, onOpen, unsized }: {
  /** Still the size of its ask: its first page may size it, whenever it is first shown. */ unsized?: boolean
  artifact: Artifact; onArchive: () => void; /** A link to another window, by its artifact's id. */ onOpen?: (artifactID: string) => void; /** Still as small as the ask: its first answer's page size, to grow to. */ onGrow?: (page: { w: number; h: number }) => void
}) {
  // What the socket brings, or what the window fetched itself while it waited, whichever is newer.
  const [polled, setPolled] = useState<Artifact | null>(null)
  const artifact = polled && polled.id === given.id && latest(polled) > latest(given) ? polled : given
  // A page a session wrote before anyone asked in it is its first version.
  const versions = artifact.versions?.length ? artifact.versions : artifact.content ? [{ at: artifact.updatedAt, content: artifact.content }] : []
  const count = versions.length
  const [shown, setShown] = useState<number | null>(null)   // null: the latest, against what was seen
  const [picked, setPicked] = useState<{ text: string; x: number; y: number } | null>(null)
  const [queued, setQueued] = useState<Asked[]>([])
  const [timeline, setTimeline] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; text: string } | null>(null)
  const [rerouting, setRerouting] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  // What the person had seen when they came: the diff is against that until they ask again.
  const base = useRef(seenVersions(artifact.id) ?? count)
  useEffect(() => { markSeen(artifact.id, count) }, [artifact.id, count])
  // Changed since the person last clicked into it: outlined until they do, then the outline fades.
  const [looked, setLooked] = useState(() => lookedVersions(artifact.id) ?? base.current)
  const unseen = count > looked
  const touched = () => { if (unseen) { markLooked(artifact.id, count); setLooked(count) } }
  const at = shown ?? count - 1
  const [diffing, setDiffing] = useStoredValue(`orchestrator.answerDiff.${artifact.id}`, true)
  // A version against the one before it; the latest against what was seen, else the one before it: never no diff when there is one.
  const since = shown === null && base.current > 0 && base.current < count ? base.current - 1 : at - 1
  const from = diffing && since >= 0 ? since : null
  // Built with the theme of the moment; a later theme goes in by message, so the page is not reloaded for it.
  const html = useMemo(() => (count ? diffAnswer(from === null ? null : versions[from].content, versions[at].content, PAGE_SCRIPT, themeOf(currentLook())) : ''),
    [versions, count, from, at])
  const busy = thinking(artifact)
  const failed = failure(artifact)
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => void api.artifact(artifact.id).then((reply) => setPolled(reply.artifact), () => {}), POLL_MS)
    return () => clearInterval(timer)
  }, [busy, artifact.id])
  const look = useLook()
  useEffect(() => { frame.current?.contentWindow?.postMessage({ sloperator: 'theme', css: themeOf(look) }, '*') }, [look])
  const answered = answeredBy(artifact)

  const send = (ask: Asked) => {
    base.current = count
    setShown(null)
    setPicked(null)
    return api.answer(artifact.workspaceID, { ...ask, artifactID: artifact.id })
  }
  // Queued asks go one at a time, each once the one before is answered; one sent counts as asked until the window says so.
  const sending = useRef(false)
  useEffect(() => { if (busy) sending.current = false }, [busy])
  useEffect(() => {
    if (busy || failed || sending.current || !queued.length) return
    sending.current = true
    setQueued((rest) => rest.slice(1))
    void send(queued[0]).catch((error) => { sending.current = false; reportError(error) })
  }, [busy, failed, queued])
  // Collapse all or expand all changes only the view; it is kept for this window until a new version comes.
  const [folded, setFolded] = useStoredValue<{ open: boolean; count: number } | null>(`orchestrator.answerFold.${artifact.id}`, null)
  const post = (open: boolean) => frame.current?.contentWindow?.postMessage({ sloperator: 'fold', open }, '*')
  const fold = (open: boolean) => { setFolded({ open, count }); post(open) }
  const step = (by: number) => {
    const next = Math.min(count - 1, Math.max(0, at + by))
    setShown(next === count - 1 ? null : next)
  }
  const key = (name: string) => {
    if (name === '[' || name === ']') step(name === ']' ? 1 : -1)
    else if (name === 'r' || name === 'R') { if (count && !busy) setRerouting(true) }
    else if (name === 'z' || name === 'Z') fold(name === 'Z')
    else if (picked) setPicked(null)
    else onArchive()
  }
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || !event.data?.sloperator) return
      if (event.data.sloperator === 'touched') touched()
      else if (event.data.sloperator === 'menu') setMenu({ x: event.data.x, y: event.data.y, text: event.data.text })
      else if (event.data.sloperator === 'key') key(event.data.key)
      else if (event.data.sloperator === 'size') { grow(event.data); if (folded && folded.count === count) post(folded.open) }
      else if (event.data.sloperator === 'window') onOpen?.(event.data.id)
      else setPicked(event.data.text ? { text: event.data.text, x: event.data.x, y: event.data.y } : null)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  })
  // A notice led here: its newest change is scrolled to and outlined again.
  useEffect(() => {
    const onShow = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== artifact.id) return
      setShown(null)
      if (count) setLooked(count - 1)
      setTimeout(() => frame.current?.contentWindow?.postMessage({ sloperator: 'show-change' }, '*'), 300)
    }
    window.addEventListener('orchestrator:show-change', onShow)
    return () => window.removeEventListener('orchestrator:show-change', onShow)
  }, [artifact.id, count])
  // Only a version that arrived while it was open may size it: never one stepped back to, a reload or a re-render.
  const sizedFor = useRef(unsized ? 0 : count)
  const grow = (page: { w: number; h: number }) => {
    if (!onGrow || shown !== null || count <= sizedFor.current) return
    sizedFor.current = count
    // Only this change of size is animated: a window dragged follows the pointer at once.
    const window_ = frame.current!.closest<HTMLElement>('.spaces-window')
    window_?.setAttribute('data-growing', '')
    setTimeout(() => window_?.removeAttribute('data-growing'), 700)
    onGrow(page)
  }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('textarea')) return
    if (!['[', ']', 'Escape', 'r', 'R', 'z', 'Z'].includes(event.key) || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    key(event.key)
  }
  const alert = failed && (
    <div className="answer-failed" role="alert">
      <span className="min-w-0 flex-1">{failed}</span>
      <button className="chip-button" title="Ask the last ask again" onClick={() => void api.answer(artifact.workspaceID, { retry: true, artifactID: artifact.id }).catch(reportError)}>Retry</button>
    </div>)
  // No answer yet: as small as the ask, with what was asked and a line that says it is being thought about.
  if (!count) {
    const asked = artifact.asks?.at(-1)
    return (
      <div className="answer answer-compact" tabIndex={-1} onKeyDown={onKey} data-testid="answer-window">
        {alert || <div className="answer-thinking" role="status">thinking</div>}
        <p className="answer-asked">{asked?.quote && <i>“{asked.quote}”</i>}{asked?.text}</p>
      </div>)
  }
  return (
    <div className="answer" tabIndex={-1} onKeyDown={onKey} onPointerDown={touched} data-unseen={unseen || undefined} data-testid="answer-window">
      <div className="spaces-artifact-bar">
        <span className={`h-1.5 w-1.5 rounded-full ${busy ? 'dot-running bg-accent' : failed ? 'bg-bad' : 'bg-ok'}`} />
        <span className="answer-route" title="Where the last ask went">{busy ? 'thinking…' : failed ? 'failed' : artifact.route ?? 'new window'}</span>
        {queued.length > 0 && <span className="answer-route" title={queued.map((ask) => ask.text).join('\n')}>{queued.length} queued</span>}
        <span className="ml-auto text-ink-500">{`v${at + 1} of ${count}${at < count - 1 ? ' · older' : ''}`}</span>
        <button className="chip-button" aria-label="Older version" title="Older version ([)" disabled={at <= 0} onClick={() => step(-1)}>[</button>
        <button className="chip-button" aria-label="Newer version" title="Newer version (])" disabled={shown === null} onClick={() => step(1)}>]</button>
        <button className="chip-button" aria-label="Collapse all" title="Collapse every chapter (z)" onClick={() => fold(false)}>Collapse</button>
        <button className="chip-button" aria-label="Expand all" title="Expand every chapter (Shift+Z)" onClick={() => fold(true)}>Expand</button>
        <button className="chip-button" aria-pressed={diffing} title="Mark what changed: green new, removed in one fold on top" onClick={() => setDiffing(!diffing)}>Diff</button>
        <button className="chip-button" aria-pressed={timeline} title="Your asks to this window: pick one to see what it changed" onClick={() => setTimeline(!timeline)}>Asks {artifact.asks?.length ?? 0}</button>
        <button className="chip-button" title="Put it in the archive (Esc); Artifacts brings it back" onClick={onArchive}>Archive</button>
      </div>
      {alert}
      <div className="answer-body">
        {busy && <div className="answer-progress" role="status" aria-label="Thinking" />}
        {timeline && (
          <ol className="answer-timeline" aria-label="Your asks">
            {(artifact.asks ?? []).map((ask, index) => {
              const version = answered[index]
              return (
                <li key={ask.at}>
                  <button aria-current={version !== null && version === at ? 'true' : undefined} disabled={version === null}
                          title={version === null ? 'Not answered yet' : `Shows version ${version + 1} and what it changed`}
                          onClick={() => setShown(version)}>
                    {ask.quote && <i>“{ask.quote}”</i>}{ask.text}<small>{new Date(ask.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{version === null ? ' · waiting' : ` · v${version + 1}`}</small>
                  </button>
                </li>)
            })}
          </ol>)}
        <iframe ref={frame} className="min-h-0 flex-1 bg-ink-950" title="Answer" sandbox="allow-scripts" srcDoc={html} data-kind="html" />
        {picked && (
          <div className="answer-quote-box" style={quoteBoxAt(picked, frame.current!)} data-testid="quote-box" role="dialog" aria-label="Ask about the quote">
            <blockquote className="answer-quote" draggable title="Drag it out onto the screen for a window of its own" onDragStart={(event) => carryQuote(event, picked.text)}>⠿ {picked.text}</blockquote>
            <AskField placeholder="Ask about this… Enter sends, ⌘Enter queues" autoFocus onCancel={() => setPicked(null)}
                      onQueue={(text) => { setQueued((list) => [...list, { text, quote: picked.text }]); setPicked(null) }}
                      onSend={(text) => send({ text, quote: picked.text })} />
          </div>)}
      </div>
      <AskField placeholder="Ask about this… Enter sends, ⌘Enter queues" onQueue={(text) => setQueued((list) => [...list, { text }])} onSend={(text) => send({ text })} />
      {rerouting && (() => {
        const box = frame.current!.getBoundingClientRect()
        const reroute = (route: string) => void api.answer(artifact.workspaceID, { artifactID: artifact.id, reroute: route }).catch(reportError)
        return <ContextMenu x={box.left + 24} y={box.top + 24} onClose={() => setRerouting(false)} items={REROUTES.filter((route) => route !== artifact.route).map((route) => ({ label: `Re-route: ${route}`, run: () => reroute(route) }))} />
      })()}
      {menu && (() => {
        const box = frame.current!.getBoundingClientRect()
        const items: MenuItem[] = [
          ...(menu.text ? [
            { label: 'Copy', run: () => void navigator.clipboard.writeText(menu.text).catch(reportError) },
            { label: 'Ask about this', run: () => setPicked({ text: menu.text, x: menu.x, y: menu.y }) },
          ] : []),
          ...(at > 0 ? [{ label: 'Older version', run: () => step(-1) }] : []),
          ...(shown !== null ? [{ label: 'Newer version', run: () => step(1) }] : []),
          { label: diffing ? 'Hide what changed' : 'Mark what changed', run: () => setDiffing(!diffing) },
          { label: 'Archive', run: onArchive },
        ]
        return <ContextMenu x={box.left + menu.x} y={box.top + menu.y} items={items} onClose={() => setMenu(null)} />
      })()}
    </div>)
}

/** Under a markdown, table or chart window: ask about it there; the answer comes in this window or one beside it. */
export function AskStrip({ artifact }: { artifact: Artifact }) {
  const failed = failure(artifact)
  return (
    <div className="ask-strip" data-testid="ask-strip">
      {thinking(artifact) && <p className="answer-thinking" role="status">Thinking…</p>}
      {failed && (
        <div className="answer-failed" role="alert">
          <span className="min-w-0 flex-1">{failed}</span>
          <button className="chip-button" title="Ask the last ask again" onClick={() => void api.answer(artifact.workspaceID, { retry: true, artifactID: artifact.id }).catch(reportError)}>Retry</button>
        </div>)}
      <AskField placeholder="Ask about this… Enter sends" onSend={(text) => api.answer(artifact.workspaceID, { text, artifactID: artifact.id })} />
    </div>)
}
