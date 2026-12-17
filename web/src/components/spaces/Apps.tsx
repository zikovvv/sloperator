import { isMarkdown } from '../../../shared/documents.ts'
import { DocumentView, useLiveFile } from '../DocumentView.tsx'
import { useEffect, useState } from 'react'
import { pageAddress, reviewRef, reviewTarget, type Artifact } from '../../../shared/spaces.ts'
import type { Project, Worktree } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import { languageOf } from '../../lib/highlight.ts'
import { useKeptValue } from '../../lib/resizable.ts'
import { reportError, toast } from '../../lib/toast.ts'
import { CodeBlock } from '../Markdown.tsx'

/** Every checkout of the project, and what can be opened on each. */
export function WorktreesApp({ project, worktrees, onOpen }: { project: Project; worktrees: Worktree[]; onOpen: (kind: 'review' | 'terminal' | 'files', worktreeID: string) => void }) {
  const [asked, setAsked] = useState('')
  const [branches, setBranches] = useState<string[] | null>(null)
  const review = () => {
    const target = reviewTarget(asked)
    if (target) onOpen('review', reviewRef(target))
    else toast('Give a branch, base...branch, or a pull request as #12.', 'info')
  }
  return (
    <div className="spaces-app" data-scroll>
      <form className="spaces-picker-row" onSubmit={(event) => { event.preventDefault(); review() }}>
        <input className="field flex-1 py-1 text-[12px]" aria-label="Branch or pull request" placeholder="A branch or #12: no worktree needed" list={`branches-${project.id}`} value={asked}
               onFocus={() => { if (!branches) void api.branches(project.path).then((reply) => setBranches(reply.branches), reportError) }} onChange={(event) => setAsked(event.target.value)} />
        <datalist id={`branches-${project.id}`}>{branches?.map((branch) => <option key={branch} value={branch} />)}</datalist>
        <button type="submit" disabled={!asked.trim()}>Review</button>
      </form>
      {worktrees.map((worktree) => (
        <div key={worktree.id} className="spaces-picker-row">
          <span className="truncate">{worktree.name}<small>{worktree.branch}</small></span>
          <button onClick={() => onOpen('review', worktree.id)}>Review</button>
          <button onClick={() => onOpen('terminal', worktree.id)}>Terminal</button>
          <button onClick={() => onOpen('files', worktree.id)}>Files</button>
        </div>))}
    </div>)
}

/** The workspace's artifacts: one click puts one on this screen. */
export function ArtifactsApp({ artifacts, onShow, onNew }: { artifacts: Artifact[]; onShow: (id: string) => void; onNew: () => void }) {
  return (
    <div className="spaces-app" data-scroll>
      <button role="menuitem" className="text-accent" onClick={onNew}>+ New artifact…</button>
      {artifacts.map((artifact) => (
        <button key={artifact.id} role="menuitem" onClick={() => onShow(artifact.id)}>
          {artifact.title}<small>{!artifact.command ? 'agent-written' : artifact.every ? `every ${artifact.every}s` : 'on request'}</small>
        </button>))}
      {!artifacts.length && <p className="px-2.5 py-2 text-ink-500">No artifacts in this workspace yet.</p>}
    </div>)
}

const SHOWN = 400
/** The files of a checkout and what is in the one picked: markdown as a page, the rest as code. */
export function FilesApp({ worktree, onWindow }: { worktree: Worktree; onWindow: (path: string) => void }) {
  const [files, setFiles] = useState<string[] | null>(null)
  const [filter, setFilter] = useKeptValue(`files.filter.${worktree.id}`, '')
  const [open, setOpen] = useKeptValue<string | null>(`files.open.${worktree.id}`, null)
  const [source, setSource] = useState(false)
  useEffect(() => {
    let live = true
    void api.tree(worktree.path, 'uncommitted').then((reply) => { if (live) setFiles(reply.files.map((file) => file.path)) }).catch(reportError)
    return () => { live = false }
  }, [worktree.path])

  const wanted = filter.trim().toLowerCase()
  const found = (files ?? []).filter((path) => path.toLowerCase().includes(wanted))
  return (
    <div className="spaces-files">
      <div className="spaces-files-list">
        <input aria-label="Find a file" placeholder="Find a file…" value={filter} onChange={(event) => setFilter(event.target.value)} />
        <div className="min-h-0 flex-1 overflow-y-auto" data-scroll>
          {!files && <p className="px-2 py-1 text-ink-500">Reading…</p>}
          {found.slice(0, SHOWN).map((path) => (
            <button key={path} aria-current={path === open} title={path} onClick={() => { setOpen(path); setSource(false) }}>{path}</button>))}
          {found.length > SHOWN && <p className="px-2 py-1 text-ink-500">{found.length - SHOWN} more: narrow the search.</p>}
          {files && !found.length && <p className="px-2 py-1 text-ink-500">No file has that in its name.</p>}
        </div>
      </div>
      <div className="spaces-files-view" data-scroll>
        {!open && <p className="p-4 text-ink-500">Pick a file on the left.</p>}
        {open && <OpenFile key={open} worktree={worktree} path={open} source={source} onSource={() => setSource(!source)} onOpen={(path) => { setOpen(path); setSource(false) }} onWindow={() => onWindow(open)} />}
      </div>
    </div>)
}

/** The file picked: markdown as a page that follows the file, the rest as code. */
function OpenFile({ worktree, path, source, onSource, onOpen, onWindow }: { worktree: Worktree; path: string; source: boolean; onSource: () => void; onOpen: (path: string) => void; onWindow: () => void }) {
  const { text, failure } = useLiveFile(`${worktree.path}/${path}`, isMarkdown(path))
  const markdown = isMarkdown(path)
  return (
    <>
      <div className="spaces-artifact-bar">
        <span className="truncate font-mono">{path}</span>
        {markdown && <button className="chip-button ml-auto" aria-pressed={source} onClick={onSource}>{source ? 'Preview' : 'Source'}</button>}
        {markdown && <button className="chip-button" onClick={onWindow} title="A window of its own, which follows the file">As a window</button>}
      </div>
      {failure && <p className="spaces-artifact-error">{failure}</p>}
      {text !== null && (markdown && !source ? <DocumentView text={text} path={path} root={worktree.path} onOpen={onOpen} placeKey={`orchestrator.fileAt.${worktree.id}.${path}`} /> : <CodeBlock text={text} language={languageOf(path.split('.').pop())} />)}
    </>)
}

/** One markdown file in a window of its own, as it is now. */
export function DocumentApp({ worktree, path, live, onOpen, onSource }: { worktree: Worktree; path: string; live: boolean; onOpen: (path: string) => void; onSource: () => void }) {
  const { text, failure } = useLiveFile(`${worktree.path}/${path}`, live)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="spaces-artifact-bar">
        <span className="truncate font-mono" title={`${worktree.path}/${path}`}>{path}</span>
        {!worktree.isMain && <span className="chip truncate">{worktree.name}</span>}
        <button className="chip-button ml-auto shrink-0" onClick={onSource} title="Open the file in the review of its checkout">Source</button>
      </div>
      {failure && <p className="spaces-artifact-error">{failure}</p>}
      {text !== null && <DocumentView text={text} path={path} root={worktree.path} onOpen={onOpen} placeKey={`orchestrator.documentAt.${worktree.id}.${path}`} />}
    </div>)
}

/** An address as typed, made whole: local ones over http, the rest over https. */
export function addressOf(typed: string): string {
  const text = typed.trim()
  if (!text) return ''
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `${/^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(text) ? 'http' : 'https'}://${text}`
  return pageAddress(whole) ?? ''
}

/**
 * A web page in a window. In the browser build it is a frame, so a site that refuses to be framed stays blank;
 * the desktop build shows it in a view of its own.
 */
export function BrowserApp({ url, onBrowse }: { url: string; onBrowse: (url: string) => void }) {
  const [typed, setTyped] = useState(url)
  const [round, setRound] = useState(0)
  useEffect(() => setTyped(url), [url])
  const desktop = navigator.userAgent.includes('Electron')
  // A page of this very origin gets no access to it: it could drive the app it is shown in.
  const own = !!url && new URL(url).origin === location.origin
  return (
    <div className="flex h-full min-h-0 flex-col">
      <form className="spaces-artifact-bar" onSubmit={(event) => { event.preventDefault(); const next = addressOf(typed); if (next) { onBrowse(next); setRound(round + 1) } else if (typed.trim()) reportError(new Error('Only http and https pages open here.')) }}>
        <button type="button" className="chip-button" aria-label="Reload" title="Reload" disabled={!url} onClick={() => setRound(round + 1)}>↻</button>
        <input className="min-w-0 flex-1 rounded-md bg-ink-950/60 px-2 py-1 font-mono text-[12px] outline-none ring-1 ring-white/5 focus:ring-accent/60" aria-label="Address" placeholder="localhost:3000, or any address"
               value={typed} onChange={(event) => setTyped(event.target.value)} />
        {url && <a className="chip-button" href={url} target="_blank" rel="noreferrer" title="Open in your own browser">↗</a>}
      </form>
      {!url ? <p className="p-4 text-ink-500">Type an address above. Pages that refuse to be shown inside another page stay blank here: open those with ↗.</p>
        : desktop ? <webview key={round} className="min-h-0 flex-1" src={url} />
          : <iframe key={round} className="min-h-0 flex-1 border-0 bg-white" title="Page" src={url} referrerPolicy="no-referrer"
                    sandbox={`allow-scripts allow-forms allow-popups allow-downloads${own ? '' : ' allow-same-origin'}`} />}
    </div>)
}
