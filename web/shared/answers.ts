import type { Artifact } from './spaces.ts'

/** Windows, not sessions: an ask becomes an HTML window that the workspace's main session edits in place. */
export interface Ask {
  at: number; text: string; /** What the person selected and asked about. */ quote?: string
  /** A screenshot of the region they marked, a file the main session reads. */ shot?: string
  /** The session it was given to. */ sessionID?: string
  /** Not yet answered in a window; false once it is. Unset on asks from before T51, read off the versions. */ open?: boolean
  /** Waiting for the ask before it in the same window: given to the session only once that one is answered. */ queued?: boolean
}
export interface AnswerVersion { at: number; content: string }

export const VERSIONS_KEPT = 50
export const ROUTE_MAX = 60
export const QUOTE_MAX = 4000
/** Asked, a window is as small as the ask: it grows to fit its answer when that comes. */
export const ANSWER_SIZE = { w: 26, h: 16 }

export const isAnswer = (artifact: Pick<Artifact, 'asks'>) => (artifact.asks?.length ?? 0) > 0
/** Shown as an answer window, with its ask box: asked in, or a page a session wrote (not a command's output). */
export const asksHere = (artifact: Pick<Artifact, 'asks' | 'view' | 'command'>) => artifact.view === 'html' ? isAnswer(artifact) || !artifact.command : isAnswer(artifact) && !ASKS_UNDER.includes(artifact.view)
/** Shown as they are, with an ask box under them, when asked in. */
export const ASKS_UNDER: Artifact['view'][] = ['markdown', 'table', 'chart', 'number', 'text', 'auto']
/** The version that answered each ask: the first page written after it, or null while it waits. */
export function answeredBy(artifact: Pick<Artifact, 'asks' | 'versions'>): Array<number | null> {
  const versions = artifact.versions ?? []
  return (artifact.asks ?? []).map((ask) => { const index = versions.findIndex((version) => version.at > ask.at); return index === -1 ? null : index })
}

/** Asked after its last version: the main session or a worker is on it. */
type Waiting = Pick<Artifact, 'asks' | 'versions' | 'failed'>
const askedSince = (artifact: Waiting) => {
  if (artifact.asks?.some((ask) => ask.open !== undefined)) return artifact.asks.find((ask) => ask.open)?.at ?? null
  const at = artifact.asks?.at(-1)?.at ?? 0
  return at > (artifact.versions?.at(-1)?.at ?? 0) ? at : null
}
/** The ask its session is on now: the oldest open one that was given to it. */
export const currentAsk = (artifact: Pick<Artifact, 'asks'>) => artifact.asks?.find((ask) => ask.open && !ask.queued)
/** Why the last ask got no answer: its turn failed after it was asked. */
export const failure = (artifact: Waiting): string | null => {
  const since = askedSince(artifact)
  return since !== null && artifact.failed && artifact.failed.at >= since ? artifact.failed.text : null
}
export const thinking = (artifact: Waiting) => askedSince(artifact) !== null && !failure(artifact)

/** An answer window keeps every page it is given: the person steps through them and sees what each changed. */
export function withVersion(artifact: Pick<Artifact, 'asks' | 'versions' | 'content'>, content: string | undefined, at: number): Pick<Artifact, 'versions'> {
  if (!artifact.asks?.length || content === undefined || content === artifact.content) return {}
  return { versions: [...(artifact.versions ?? []), { at, content }].slice(-VERSIONS_KEPT) }
}

/** A window is named after the ask that made it, on one line. */
export function askTitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 60 ? `${line.slice(0, 59)}…` : line
}

/** Where an answer is placed: the point asked at, kept on the screen. */
export function answerRect(x: unknown, y: unknown): { x: number; y: number; w: number; h: number } | undefined {
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined
  return { x: Math.min(100 - ANSWER_SIZE.w, Math.max(0, x)), y: Math.min(100 - ANSWER_SIZE.h, Math.max(0, y)), ...ANSWER_SIZE }
}

/** Grown to fit its answer: as tall as the page, up to most of the screen, wide enough for it, and moved in to stay on screen. */
export function grownRect(rect: { x: number; y: number; w: number; h: number }, page: { w: number; h: number }, stage: { w: number; h: number }) {
  const round = (value: number) => Math.round(value * 10) / 10
  // Its size only, in the room it has where it is: a window's place is the person's.
  const w = round(Math.max(rect.w, Math.min(70, 100 - rect.x, Math.max(40, ((page.w + 40) / stage.w) * 100))))
  const h = round(Math.max(rect.h, Math.min(80, 100 - rect.y, ((page.h + 90) / stage.h) * 100)))
  return { x: rect.x, y: rect.y, w, h }
}

/** What the main session gets: the person's words first, so a first ask still names the workspace. */
export function askMessage(artifact: Pick<Artifact, 'id' | 'title'>, said: string, edit: boolean, quote?: string, shot?: string): string {
  const quoted = quote ? `${quote.split('\n').map((line) => `> ${line}`).join('\n')}\n\n` : ''
  const marked = shot ? ` The region of the screen they marked is the screenshot ${shot}: read it first.` : ''
  return `${quoted}${said}\n\n(Asked in answer window ${artifact.id} "${artifact.title}": ${edit ? 'a later ask there' : 'a new window'}.${marked} Answer by writing that artifact with update_artifact, routed as the answer-window rules say.)`
}

/** The person's words of an ask, without the note on where to answer it: what a namer should read. */
export const askWords = (message: string) => message.replace(/\n\n\(Asked in answer window [^\n]*\)$/, '')

/** Said first to a main session and every worker: the person sees windows, never transcripts. */
export const WINDOWS_ONLY = 'HOW THE PERSON SEES YOUR WORK. The person never reads transcripts; they see only windows. '
  + 'Anything meant for them goes into a window: an answer window, a ticket list, or a decision card with buttons. Text written only here is never seen. '
  + 'Your plan is your ticket list: keep it current with TodoWrite, one item per ticket (a quality loop round, a PR, a fix). '
  + 'read_asks gives every window and every ask the person made in this workspace: read it before you start, so nothing they said elsewhere is missed. '
  + 'A decision only the person can make is a decision card: ask it with AskUserQuestion, two to four options, the one you recommend first; it shows in your window with its buttons. '
  + 'This transcript is an audit log and nothing more: one terse line per step with its rough reason ("route: edit in place, ask refines Costs"). '
  + 'No prose, no summaries, no tables, no closing remarks. '
/** Said next to a main session: it routes, and the work goes elsewhere. */
export const ROUTER_ONLY = 'As the main session you never do heavy work yourself: you route, make small window edits, and hand everything else to sub-sessions or throwaway subagents. '

export const ANSWER_RULES = 'Answer windows: the person asks by double-clicking a screen, and each ask reaches you naming its window. You are the router. '
  + 'Answer every ask by writing that window\'s artifact with update_artifact as one whole HTML page, never in chat; reply in chat with one line. '
  + 'The person reads collapsed headlines and skims; walls of text are not read. Each answer is a chapter: '
  + '<details open class="chapter" data-n="1"><summary>1. HEADLINE</summary><div class="tldr">TL;DR</div>BREAKDOWN</details>. '
  + 'HEADLINE: 3-12 words that state the conclusion, so it reads collapsed ("Socket dies silently, heartbeat fixes it"), never a topic ("Answer", "Update", "Analysis"). '
  + 'TL;DR: the answer in one or two sentences, at most 240 characters. BREAKDOWN, visual first: a table for any comparison or anything with two attributes or more, '
  + 'a list for steps, inline SVG for flows, structures and numbers, CSS animation (@keyframes) where something changes over time, <div class="callout"> for a decision or a warning, '
  + 'numbers over adjectives; paragraphs only as short glue (at most 350 characters, never three in a row). The app rejects a chapter that breaks these rules and says what to change. '
  + 'The window gives the page the app\'s own theme: colour it only with its variables, as rgb(var(--ink-950)) for the page, '
  + '--ink-900 to --ink-800 for panels and borders, --ink-100 to --ink-300 for words, --accent, and --ok, --warn, --bad for meaning; never hard-coded colours, no font size or background on body. '
  + 'A later ask in a window, routed roughly so: (1) it refines what the page says: edit the page in place, and prefer this whenever it fits; '
  + '(2) it is unrelated or purely additive: call append_chapter(artifact, title, tldr, html) with only the new chapter\'s headline, TL;DR and breakdown; the app puts it at the end, numbered after the last, and closes the earlier ones untouched. Never update_artifact for this: update_artifact is only for refining the page in place; '
  + '(3) it is a detour with a big answer or one the person will likely come back to: make a new window (add_artifact, view html, beside the window asked in), answer there with '
  + '<a href="#window:ASKED_IN_ID">back to TITLE</a> on top, add <a href="#window:NEW_ID">TITLE</a> to the window asked in, and set that one\'s route to "new window". '
  + 'Set the route of the window you wrote to "edited in place" or "new chapter"; the first answer in a new window leaves its route "new window". The window shows the person what changed. '
  + 'Work that takes more than a minute goes to a sub-session (start_subsession) told to write that artifact, and you set its route to "sent to <the sub-session\'s title>"; '
  + 'a quick lookup goes to a throwaway subagent (the Task tool). '
  + 'An ask to load, show or open something in a viewer or window is done in that same turn: open it (place_window, add_artifact), then answer with one line and a link to it; never only reply in chat, never ask back first. '
  + 'Updates ripple: after you write a window, check this workspace\'s other windows (list_workspaces, its artifacts) for any the change makes wrong or stale: '
  + 'a fact stated there too, a decision it rests on, a status. Edit each of those in place as well, and set its route to "updated from <the window you wrote>". Usually there are none; never touch one the change does not affect.'

const escapeHTML = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** The page's chapters: its outermost <details>, each with where its opening tag is. */
function chaptersOf(html: string): Array<{ start: number; tag: string }> {
  const found: Array<{ start: number; tag: string }> = []
  let depth = 0
  for (const match of html.matchAll(/<details\b[^>]*>|<\/details\s*>/gi)) {
    if (match[0][1] === '/') { depth = Math.max(0, depth - 1); continue }
    if (depth === 0) found.push({ start: match.index!, tag: match[0] })
    depth += 1
  }
  return found
}
const GENERIC = new Set(['answer', 'answers', 'update', 'updates', 'analysis', 'summary', 'response', 'result', 'results', 'findings', 'overview', 'details',
  'notes', 'info', 'information', 'question', 'questions', 'follow', 'up', 'followup', 'chapter', 'new', 'more', 'reply', 'output', 'report', 'status', 'misc', 'other',
  'tldr', 'breakdown', 'part', 'section', 'explanation', 'the', 'a', 'an', 'to', 'your', 'my', 'our', 'on', 'about', 'of', 'for', 'this', 'that', 'and', 'ask', 're'])
const textOf = (html: string) => html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, 'x').replace(/\s+/g, ' ').trim()
/** A chapter's title without the number the app puts before it. */
export const bareTitle = (title: string) => title.trim().replace(/^\d+[a-z]?[.)]\s*/i, '')

/** Why a chapter title is no headline, or null. */
export function titleProblem(title: string): string | null {
  const words = bareTitle(title).split(/\s+/).filter(Boolean)
  const example = 'a headline that says the conclusion, as "Socket dies silently, heartbeat fixes it"'
  if (words.length < 3 || words.length > 12) return `The title "${title}" has ${words.length} word${words.length === 1 ? '' : 's'}: give ${example}, 3 to 12 words.`
  if (words.every((word) => GENERIC.has(word.toLowerCase().replace(/[^a-z0-9]/g, '')) || /^\d*$/.test(word.replace(/[^a-z0-9]/gi, ''))))
    return `The title "${title}" names a topic, not what was found: give ${example}.`
  return null
}

/** Why a TL;DR is not one or two short sentences, or null. */
export function tldrProblem(tldr: string): string | null {
  const plain = textOf(tldr)
  if (!plain) return 'A TL;DR is required: one or two sentences with the answer, at most 240 characters.'
  if (plain.length > 240) return `The TL;DR is ${plain.length} characters: cut it to at most 240, one or two sentences with the answer.`
  if ((plain.match(/[.!?]+(?=\s+[A-Z(]|\s*$)/g) ?? []).length > 2) return 'The TL;DR has more than two sentences: keep the answer in one or two.'
  return null
}

const VISUAL = /<(table|ul|ol|svg|figure|details|blockquote|aside|pre|img|video|dl|li|td|th)\b|<\/(li|td|th|ul|ol|table|details|figure|blockquote|aside|summary|dl)\s*>|class\s*=\s*["'][^"']*\b(callout|tldr|card|grid|steps)\b/i
/** Why a breakdown reads as a wall of text, with what to change, or null. */
export function bodyProblem(html: string): string | null {
  const source = html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
  const paragraphs = [...source.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)].map((match) => ({ start: match.index!, end: match.index! + match[0].length, length: textOf(match[1]).length }))
  const long = paragraphs.findIndex((paragraph) => paragraph.length > 350)
  if (long !== -1) return `Paragraph ${long + 1} is ${paragraphs[long].length} characters: split it, or turn it into a list or a table (at most 350 characters a paragraph).`
  let run = 0
  for (let index = 1; index <= paragraphs.length; index += 1) {
    const joined = index < paragraphs.length && !VISUAL.test(source.slice(paragraphs[index - 1].end, paragraphs[index].start))
    if (joined) { run += 1; continue }
    if (run >= 3) return `Paragraphs ${index - run}-${index} come one after another with nothing between: turn them into a table or a list, or put a diagram or a callout between them.`
    run = 0
  }
  const words = textOf(source).length
  if (words > 1200 && !/<(table|ul|ol|svg)\b/i.test(source)) return `This is ${words} characters of text with no table, list or diagram: put what compares in a table, steps in a list, a flow or structure in an inline SVG.`
  return null
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** The page's outermost chapters, whole, with their titles. */
export function chapterBlocks(html: string): Array<{ html: string; title: string; inner: string }> {
  const blocks: Array<{ html: string; title: string; inner: string }> = []
  let depth = 0, start = 0
  for (const match of html.matchAll(/<details\b[^>]*>|<\/details\s*>/gi)) {
    if (match[0][1] !== '/') { if (depth === 0) start = match.index!; depth += 1; continue }
    depth = Math.max(0, depth - 1)
    if (depth) continue
    const whole = html.slice(start, match.index! + match[0].length)
    const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(whole)
    blocks.push({ html: whole, title: summary ? textOf(summary[1]) : '', inner: summary ? whole.slice(summary.index + summary[0].length) : whole })
  }
  return blocks
}
const hasTldr = (html: string) => /class\s*=\s*["'][^"']*\btldr\b/i.test(html)
/** Why a whole answer page written by update_artifact breaks the rules; chapters it left as they were are not judged again. */
export function pageProblem(before: string, after: string): string | null {
  if (!hasTldr(after)) return 'The page needs a TL;DR callout, <div class="tldr">the answer in one or two sentences</div>, at the top of each chapter.'
  const chapters = chapterBlocks(after)
  if (!chapters.length) return before === after ? null : bodyProblem(after)
  for (const chapter of chapters.filter((chapter) => !before.includes(chapter.html))) {
    const where = `Chapter "${chapter.title}": `
    const problem = titleProblem(chapter.title) ?? (hasTldr(chapter.inner) ? null : 'it needs a <div class="tldr">…</div> right under its <summary>.') ?? bodyProblem(chapter.inner)
    if (problem) return where + problem
  }
  return null
}

/** A new chapter at the end, numbered after the last; earlier chapters only lose `open`, nothing else of them changes. */
export function appendChapter(html: string, title: string, tldr: string, body: string): { content: string; n: number } {
  const chapters = chaptersOf(html)
  const numbers = chapters.map(({ tag }) => Number(/data-n="(\d+)"/.exec(tag)?.[1] ?? NaN)).filter((n) => !Number.isNaN(n))
  const n = numbers.length ? Math.max(...numbers) + 1 : chapters.length + 1
  let closed = html
  for (const { start, tag } of [...chapters].reverse()) {
    const shut = tag.replace(/\s+open(=(""|"open"|'open'|open))?(?=[\s>])/i, '')
    if (shut !== tag) closed = closed.slice(0, start) + shut + closed.slice(start + tag.length)
  }
  const chapter = `<details open class="chapter" data-n="${n}"><summary>${n}. ${escapeHTML(bareTitle(title))}</summary><div class="tldr">${escapeText(tldr.trim())}</div>${body}</details>`
  const end = closed.search(/<\/body\s*>/i)
  return { content: end === -1 ? `${closed}${closed && !closed.endsWith('\n') ? '\n' : ''}${chapter}` : `${closed.slice(0, end)}${chapter}${closed.slice(end)}`, n }
}
