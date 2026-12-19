import type { ModelCatalog } from '../../shared/models.ts'
import type { Session } from '../../shared/types.ts'
import { api } from '../lib/api.ts'
import { reportError } from '../lib/toast.ts'
import { ModelSelect } from './ModelSelect.tsx'
import { AccountSelect } from './Accounts.tsx'

export const EFFORTS: Record<Session['engine'], Array<string | null>> = {
  claude: [null, 'low', 'medium', 'high', 'xhigh', 'max'],
  codex: [null, 'minimal', 'low', 'medium', 'high', 'xhigh'],
}
/** What each engine runs at when no effort is asked for; the chooser says so instead of "Effort". */
export const DEFAULT_EFFORT: Record<Session['engine'], string> = { claude: 'high', codex: 'medium' }
export const ACCESS: Array<[Session['accessMode'], string]> = [
  ['safe', 'Read only'], ['edits', 'Auto edits'], ['full', 'Full access'],
]

/** What a session runs on: engine, model, effort and what it may do. Changed at once, in effect from its next turn. */
export function SessionControls({ session, catalog }: { session: Session; catalog: ModelCatalog }) {
  const set = (changes: Partial<Session>) => void api.patchSession(session.id, changes).catch(reportError)
  return (
    <>
      <select className="chip-button" aria-label="Engine" value={session.engine} onChange={(event) => set({ engine: event.target.value as Session['engine'] })}>
        <option value="claude">Claude</option>
        <option value="codex">Codex</option>
      </select>
      <ModelSelect engine={catalog[session.engine]} value={session.model ?? catalog[session.engine].strongest} onChange={(model) => set({ model })} />
      <select className="chip-button" aria-label="Reasoning effort" value={session.effort ?? ''} onChange={(event) => set({ effort: event.target.value || null })}>
        {EFFORTS[session.engine].map((value) => (
          <option key={value ?? 'default'} value={value ?? ''}>{value ?? `${DEFAULT_EFFORT[session.engine]} (default)`}</option>))}
      </select>
      <select className="chip-button" aria-label="Access mode" value={session.accessMode}
              title="Read only: nothing is changed. Auto edits: files are edited without asking; commands, the web and questions come to you in the chat. Full access: nothing asks."
              onChange={(event) => set({ accessMode: event.target.value as Session['accessMode'] })}>
        {ACCESS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <AccountSelect session={session} />
    </>)
}
