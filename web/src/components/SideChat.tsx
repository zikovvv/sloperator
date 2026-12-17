import type { Session } from '../../shared/types.ts'
import { api } from '../lib/api.ts'
import type { LogDensity } from '../lib/density.ts'
import { reportError } from '../lib/toast.ts'
import { useSessionItems } from './spaces/WindowFrame.tsx'
import { Chat } from './Chat.tsx'

const noComments = () => {}

/** A question asked aside, over whatever is on screen. Closing it archives it; keeping it makes it a session like any other. */
export function SideChat({ session, about, home, connected, running, density, onOpenFile, onKeep, onClose }: {
  session: Session; about: string; home: string; connected: boolean; running: boolean; density: LogDensity
  onOpenFile: (reference: string) => void; onKeep: () => void; onClose: () => void
}) {
  const { items, loaded } = useSessionItems(session, connected)
  return (
    <section className="side-chat" aria-label="Side chat" data-testid="side-chat">
      <header className="flex items-center gap-2 border-b border-ink-800 px-3 py-1.5 text-[12px]">
        <span className="min-w-0 flex-1 truncate"><b className="font-semibold">Side chat</b> <span className="text-ink-500">beside {about}</span></span>
        <button className="chip-button" title="Make it a session like any other, and open it" onClick={onKeep}>Keep</button>
        <button className="icon-button" aria-label="Close side chat" title="Close it: it goes to the archive" onClick={onClose}>✕</button>
      </header>
      <Chat session={session} items={items} running={running} skills={[]} comments={[]} onRemoveComment={noComments} onClearComments={noComments}
            onOpenFile={onOpenFile} density={density} resolveImage={(src) => api.rawFileURL(src.startsWith('/') ? src : `${home}/${src}`)}
            empty={loaded ? 'Asked.' : null} onContinue={() => void api.retry(session.id).catch(reportError)} />
    </section>)
}
