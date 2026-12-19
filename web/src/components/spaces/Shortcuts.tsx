/** Every key Spaces answers to. */
export const SHORTCUTS: Array<[string, string]> = [
  ['⌥↑', 'The switcher: every project and workspace, with their screens'],
  ['↑ ↓', 'In the switcher: the workspace before or after, on its main screen'],
  ['⇧↑ ⇧↓', 'In the switcher: the first workspace of the project before or after'],
  ['← →', 'In the switcher: along the screens of a workspace'],
  ['Enter', 'In the switcher: go there, the main session ready for you to type'],
  ['1–9', 'In the switcher: that workspace of the project'],
  ['Tab', 'In the switcher: names only, or thumbnails'],
  ['Type', 'In the switcher: find a project, workspace, session or window'],
  ['Esc', 'Close what is open'],
  ['⌥`', 'Back to the workspace before; again, with ⌥ held, further back'],
  ['⌥I', 'The workspace\'s brief and what happened since you looked'],
  ['⌥R', 'Drag out a region of the screen and ask about its picture'],
  ['⌥A, or double-click the screen', 'Ask: the answer comes as a window, edited in place'],
  ['[ ]', 'In an answer window: older and newer versions; Esc archives it'],
  ['⌥← ⌥→', 'The screen beside this one; past the ends, a new one'],
  ['⌥1–9', 'A screen by its number'],
  ['⌥↓', "This screen's windows, spread out"],
  ['⌥⌫', 'Remove this screen; its windows go next door'],
  ['⌘K', 'Find anything, the global manager too'],
  ['?', 'This list'],
]

/** The list of keys, over everything until Esc or a click. */
export function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40" role="dialog" aria-modal="true" aria-label="Keys" onClick={onClose}
         onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape' || event.key === '?') { event.preventDefault(); onClose() } }}>
      <div className="spaces-keys" onClick={(event) => event.stopPropagation()}>
        <h2>Keys</h2>
        <dl>{SHORTCUTS.map(([keys, what]) => <div key={keys}><dt>{keys}</dt><dd>{what}</dd></div>)}</dl>
        <button autoFocus className="btn mt-3" onClick={onClose}>Close</button>
      </div>
    </div>)
}
