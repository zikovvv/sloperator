import { useEffect, useState } from 'react'
import type { Session } from '../../shared/types.ts'
import { api, type AccountsReply } from '../lib/api.ts'
import { quiet } from '../lib/quiet.ts'
import { reportError, toast } from '../lib/toast.ts'

let shared: AccountsReply | null = null
const listeners = new Set<(reply: AccountsReply) => void>()
/** The accounts, fetched once and shared by every place that shows them; reload() after a change. */
export function useAccounts(): [AccountsReply | null, () => void] {
  const [reply, setReply] = useState(shared)
  const reload = () => void api.accounts().then((next) => { shared = next; listeners.forEach((listener) => listener(next)) }).catch(quiet)
  useEffect(() => {
    listeners.add(setReply)
    if (!shared) reload()
    return () => { listeners.delete(setReply) }
  }, [])
  return [reply, reload]
}

/** Which Claude login a session runs on; moving it restarts its process on its next turn, the conversation kept. */
export function AccountSelect({ session }: { session: Session }) {
  const [reply] = useAccounts()
  if (!reply || reply.accounts.length < 2 || session.engine !== 'claude') return null
  return (
    <select className="chip-button" aria-label="Account" title="The Claude login this session runs on" value={session.accountID ?? ''}
            onChange={(event) => void api.patchSession(session.id, { accountID: event.target.value || undefined } as Partial<Session>).catch(reportError)}>
      <option value="">{`${reply.accounts.find((account) => account.id === reply.defaultAccountID)?.name ?? 'Default'} (default)`}</option>
      {reply.accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
    </select>)
}

/** Settings, Accounts: add a login, sign in to it in a terminal, pick the default, see usage, move limited sessions. */
export function AccountsSettings({ settings, save, onSignIn }: { settings: { defaultAccountID?: string | null }; save: (patch: Record<string, unknown>) => void; onSignIn: (accountID: string) => void }) {
  const [reply, reload] = useAccounts()
  const [name, setName] = useState('')
  const [usage, setUsage] = useState<Record<string, any>>({})
  if (!reply) return null
  const isDefault = (id: string) => (settings.defaultAccountID ?? 'machine') === id
  const add = () => {
    const named = name.trim()
    if (!named) return
    void api.addAccount(named).then((account) => { setName(''); reload(); onSignIn(account.id) }).catch(reportError)
  }
  const showUsage = (id: string) => void api.accountUsage(id).then((value) => setUsage((current) => ({ ...current, [id]: value }))).catch(reportError)
  return (
    <section className="mb-4" aria-label="Accounts">
      <div className="label mb-1">Claude accounts</div>
      <ul className="mb-2 flex flex-col gap-1.5">
        {reply.accounts.map((account) => (
          <li key={account.id} className="rounded-lg border border-ink-700 p-2 text-[12px]" aria-label={account.name}>
            <div className="flex items-center gap-2">
              <input type="radio" name="default-account" aria-label={`Default: ${account.name}`} checked={isDefault(account.id)}
                     onChange={() => { save({ defaultAccountID: account.id === 'machine' ? null : account.id }); setTimeout(reload, 600) }} />
              <span className="font-semibold">{account.name}</span>
              <span className="min-w-0 flex-1 truncate text-ink-400">{account.email ? `${account.email}${account.organization ? ` · ${account.organization}` : ''}` : 'Not signed in'}</span>
              <span className="text-ink-500">{account.sessions} sessions</span>
              <button className="chip-button" onClick={() => showUsage(account.id)}>Usage</button>
              {account.id !== 'machine' && <button className="chip-button" onClick={() => onSignIn(account.id)}>Sign in</button>}
              {!!reply.limited.length && <button className="chip-button" title="Sessions that hit their limit run here from their next turn"
                onClick={() => void api.moveToAccount(account.id).then(({ moved }) => { toast(`${moved.length} sessions now run on ${account.name}.`, 'info'); reload() }).catch(reportError)}>Move {reply.limited.length} limited here</button>}
              {account.id !== 'machine' && <button className="chip-button" title="Keeps its folder and login; its sessions go back to the default" onClick={() => void api.removeAccount(account.id).then(reload).catch(reportError)}>Remove</button>}
            </div>
            {usage[account.id] && (usage[account.id].error
              ? <p className="mt-1 text-ink-400">{usage[account.id].error}</p>
              : <p className="mt-1 text-ink-300">{usage[account.id].plan}: {usage[account.id].limits.map((limit: any) => `${limit.label} ${Math.round(limit.percent)}%`).join(' · ')}</p>)}
          </li>))}
      </ul>
      <div className="flex gap-2">
        <input className="field flex-1" placeholder="Name a new account, e.g. Second Max" aria-label="New account name" value={name}
               onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') add() }} />
        <button className="btn" onClick={add}>Add and sign in</button>
      </div>
      <p className="mt-1 text-[11px] text-ink-400">Each account signs in in a terminal here, with your own credentials; the app keeps no password or token. A session can be moved to another account from its header.</p>
    </section>)
}
