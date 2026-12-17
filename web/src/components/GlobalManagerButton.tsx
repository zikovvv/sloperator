/** One click from any interface to the app-wide manager: it makes projects and sets up their workspaces. */
export function GlobalManagerButton({ working, asking, className, onOpen }: { working: boolean; asking: boolean; className: string; onOpen: () => void }) {
  return (
    <button className={className} aria-label="Global manager" title={asking ? 'The global manager needs you' : 'The global manager: makes projects and sets up their workspaces'} onClick={onOpen}>
      {(working || asking) && <span className={`dot-running h-1.5 w-1.5 rounded-full ${asking ? 'bg-warn' : 'bg-accent'}`} />}Global<span className="pill-wide">manager</span>{asking && <span className="text-accent">!</span>}
    </button>)
}
