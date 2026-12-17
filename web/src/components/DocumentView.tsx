import { useEffect, useMemo, useRef, useState } from 'react'
import { decoded, linkedPath } from '../../shared/documents.ts'
import { api } from '../lib/api.ts'
import { toast } from '../lib/toast.ts'
import { useStoredScroll } from '../lib/resizable.ts'
import { Markdown } from './Markdown.tsx'

const LOOK_MS = 1500

/** Markdown as a page. Links go from the document's own folder; those inside it scroll there. */
export function DocumentView({ text, path, root, onOpen, placeKey }: {
  text: string
  /** Where it is in the checkout at `root`. */
  path: string
  /** Null when it is not a checkout on disk: no pictures then. */
  root: string | null
  /** A path of the checkout, with `:12` for a line. */
  onOpen: (path: string) => void
  placeKey: string
}) {
  const page = useRef<HTMLDivElement>(null)
  useStoredScroll(page, placeKey)
  const open = useRef(onOpen)
  open.current = onOpen
  const links = useMemo(() => ({
    go: (href: string) => {
      const [target, heading] = href.split('#')
      if (!target) {
        const named = decoded(heading)
        ;[...page.current!.querySelectorAll<HTMLElement>('[data-slug]')].find((element) => element.dataset.slug === named)?.scrollIntoView({ block: 'start' })
        return
      }
      const to = linkedPath(path, target)
      const line = /^L(\d+)/.exec(heading ?? '')   // as GitHub links a line of code
      if (to) open.current(line ? `${to}:${line[1]}` : to)
      else toast('That link leads out of the project.', 'info')
    },
    picture: (src: string) => { const to = root && linkedPath(path, src); return to ? api.rawFileURL(`${root}/${to}`) : null },
  }), [path, root])
  return (
    <div ref={page} className="document-page" data-testid="document" data-quote-label={path}>
      <div><Markdown text={text} onOpenFile={links.go} resolveImage={links.picture} /></div>
    </div>)
}

/** The text of a file as it is now: looked at again while it is on screen, sent only when it changed. */
export function useLiveFile(path: string, live: boolean) {
  const [file, setFile] = useState<{ path: string; text: string } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let left = false
    let version: string | undefined
    let timer: ReturnType<typeof setTimeout>
    const look = () => {
      const again = () => { if (!left && live) timer = setTimeout(look, LOOK_MS) }
      if (version && document.hidden) return again()
      void api.fileNow(path, version).then((reply) => {
        if (left) return
        setFailure(null)
        if (reply.text !== undefined) setFile({ path, text: reply.text })
        version = reply.version
      }, (error: Error) => { if (!left) { setFailure(error.message); version = undefined } }).then(again)
    }
    look()
    return () => { left = true; clearTimeout(timer) }
  }, [path, live])
  return { text: file?.path === path ? file.text : null, failure }
}
