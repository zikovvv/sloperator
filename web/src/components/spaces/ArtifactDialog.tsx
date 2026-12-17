import { useState } from 'react'
import { parseOutput } from '../../../shared/artifactView.ts'
import { ARTIFACT_VIEWS, type Artifact, type ArtifactRun, type ArtifactView, type Workspace } from '../../../shared/spaces.ts'
import type { Worktree } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import { reportError, toast } from '../../lib/toast.ts'
import { useEscape } from '../../lib/useEscape.ts'
import { ConfirmDialog } from '../ConfirmDialog.tsx'
import { Rendering } from './ArtifactView.tsx'

/** Starting points for the things people watch most; each is a plain command to edit. */
export const PRESETS: Array<{ title: string; command: string; every: number; view: ArtifactView }> = [
  { title: 'Pods running', command: 'runpodctl get pod', every: 60, view: 'table' },
  { title: 'GPU use', command: 'nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total --format=csv', every: 15, view: 'table' },
  { title: 'Machines running', command: "aws ec2 describe-instances --filters Name=instance-state-name,Values=running --query 'Reservations[].Instances[].{id:InstanceId,type:InstanceType,launched:LaunchTime}' --output json", every: 300, view: 'table' },
  { title: 'Open pull requests', command: 'gh pr list --json number,title,headRefName,isDraft,reviewDecision', every: 300, view: 'table' },
  { title: 'Containers', command: "docker ps --format 'table {{.Names}}\\t{{.Status}}\\t{{.Ports}}'", every: 30, view: 'table' },
  { title: 'Loss curve', command: "(echo step loss; grep -o 'step [0-9]* loss [0-9.]*' train.log | awk '{print $2, $4}' | tail -n 500)", every: 30, view: 'chart' },
  { title: 'Log tail', command: 'tail -n 40 train.log', every: 15, view: 'text' },
  { title: 'Disk', command: 'df -h .', every: 300, view: 'table' },
]
const EVERY: Array<[number, string]> = [[10, '10 s'], [30, '30 s'], [60, '1 min'], [300, '5 min'], [900, '15 min'], [3600, '1 h'], [0, 'only when asked']]

type Mode = 'describe' | 'command' | 'agent'

/** Makes or changes an artifact: described to the manager, as a command, or as something an agent keeps written. */
export function ArtifactDialog({ workspace, worktrees, artifact, screenID, onClose }: {
  workspace: Workspace
  worktrees: Worktree[]
  artifact?: Artifact
  screenID: string
  onClose: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  useEscape(confirming ? () => {} : onClose)   // Esc in the confirmation closes only it
  const [mode, setMode] = useState<Mode>(artifact ? (artifact.command ? 'command' : 'agent') : 'describe')
  const [wish, setWish] = useState('')
  const [title, setTitle] = useState(artifact?.title ?? '')
  const [description, setDescription] = useState(artifact?.description ?? '')
  const [command, setCommand] = useState(artifact?.command ?? '')
  const [worktreeID, setWorktreeID] = useState(artifact?.worktreeID ?? '')
  const [every, setEvery] = useState(artifact?.every ?? 60)
  const [view, setView] = useState<ArtifactView>(artifact?.view ?? 'auto')
  const [trial, setTrial] = useState<ArtifactRun | null>(null)
  const [busy, setBusy] = useState(false)
  const act = (work: () => Promise<unknown>) => { setBusy(true); void work().then(onClose, (error) => { setBusy(false); reportError(error) }) }

  const ask = () => act(async () => {
    await api.askWorkspace(workspace.id, `Make a live artifact for this workspace and put it on screen: ${wish.trim()}. `
      + 'Use add_artifact with a shell command that prints JSON or a table and a sensible refresh interval; run the command once yourself first to check it works.', screenID)
    toast('Asked the main session: its window shows the artifact when it is made.', 'info')
  })
  const save = () => act(async () => {
    const fields = { title, description, every, view, ...(mode === 'command' ? { command, worktreeID: worktreeID || null } : {}) }
    if (artifact) { await api.patchArtifact(artifact.id, fields); return }
    if (mode === 'command') { await api.createArtifact(workspace.id, { ...fields, screenID }); return }
    // Kept written by an agent: a watcher session of its own, asked for the first version at once.
    const watcher = await api.workspaceSession(workspace.id, { title: `Watcher · ${title}`, role: 'watcher' })
    const made = await api.createArtifact(workspace.id, { ...fields, view: 'markdown', watcherID: watcher.session.id, screenID })
    await api.runArtifact(made.artifact.id)
  })
  const tryIt = () => { setBusy(true); void api.tryArtifact(workspace.id, command, worktreeID || null).then((reply) => setTrial(reply.run), reportError).finally(() => setBusy(false)) }
  const ready = title.trim() && (mode === 'agent' ? description.trim() : command.trim())

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onClick={onClose} role="dialog" aria-modal="true" aria-label={artifact ? 'Edit artifact' : 'New artifact'}>
      <div className="max-h-[90vh] w-[680px] max-w-[94vw] overflow-y-auto rounded-xl border border-ink-700 bg-ink-900 p-4 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <h2 className="mb-3 text-[15px] font-semibold">{artifact ? `Edit ${artifact.title}` : `New artifact in ${workspace.title}`}</h2>
        {!artifact && (
          <div className="mb-3 flex rounded-lg bg-ink-850 p-0.5" role="tablist">
            {([['describe', 'Describe it'], ['command', 'A command'], ['agent', 'Written by an agent']] as const).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={mode === id} onClick={() => { setMode(id); setEvery(id === 'agent' ? 0 : 60) }}
                      className={`flex-1 rounded-md px-2 py-1.5 text-[12px] ${mode === id ? 'bg-ink-700 text-lift' : 'text-ink-400'}`}>{label}</button>))}
          </div>)}

        {mode === 'describe' && (
          <>
            <textarea className="field h-28 text-[13px]" autoFocus aria-label="What to watch" value={wish} onChange={(event) => setWish(event.target.value)}
                      placeholder="RunPod pods running, with GPU type and cost per hour; red when one has been idle for an hour" />
            <p className="mt-1 text-[11px] text-ink-400">The main session writes the command, checks it runs, and puts the artifact on this screen.</p>
            <div className="mt-3 flex justify-end gap-2">
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn-primary" disabled={!wish.trim() || busy} onClick={ask}>Ask the main session</button>
            </div>
          </>)}

        {mode !== 'describe' && (
          <>
            {mode === 'command' && !artifact && (
              <div className="mb-3 flex flex-wrap gap-1" aria-label="Presets">
                {PRESETS.map((preset) => (
                  <button key={preset.title} className="chip-button" onClick={() => { setTitle(preset.title); setCommand(preset.command); setEvery(preset.every); setView(preset.view); setTrial(null) }}>{preset.title}</button>))}
              </div>)}
            <label className="label">Title</label>
            <input className="field mb-2 mt-1" aria-label="Title" value={title} onChange={(event) => setTitle(event.target.value)} />
            <label className="label">{mode === 'agent' ? 'What it should say' : 'Description'}</label>
            <input className="field mb-2 mt-1" aria-label="Description" value={description} onChange={(event) => setDescription(event.target.value)}
                   placeholder={mode === 'agent' ? 'Where each experiment stands and what to look at next, in five lines' : 'Optional'} />
            {mode === 'command' && (
              <>
                <label className="label">Command</label>
                <textarea className="field mb-2 mt-1 h-20 font-mono text-[12px]" aria-label="Command" value={command} onChange={(event) => { setCommand(event.target.value); setTrial(null) }}
                          placeholder="Prints JSON or a table; runs in the checkout below" />
                <div className="mb-2 grid grid-cols-3 gap-2">
                  <label className="text-[11px] text-ink-400">Runs in
                    <select className="field mt-1" aria-label="Runs in" value={worktreeID} onChange={(event) => setWorktreeID(event.target.value)}>
                      <option value="">The project's checkout</option>
                      {worktrees.filter((worktree) => !worktree.isArchived && !worktree.isMain).map((worktree) => <option key={worktree.id} value={worktree.id}>{worktree.name}</option>)}
                    </select>
                  </label>
                  <EverySelect every={every} onChange={setEvery} />
                  <label className="text-[11px] text-ink-400">Shown as
                    <select className="field mt-1" aria-label="Shown as" value={view} onChange={(event) => setView(event.target.value as ArtifactView)}>
                      {ARTIFACT_VIEWS.map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  </label>
                </div>
              </>)}
            {mode === 'agent' && <div className="mb-2 w-1/3"><EverySelect every={every} onChange={setEvery} agent /></div>}
            {trial && (
              <div className="spaces-trial" data-testid="trial">
                <p className={trial.ok ? 'text-ok' : 'text-bad'}>{trial.ok ? `Ran in ${trial.ms} ms` : `Failed${trial.exitCode !== null ? ` (exit ${trial.exitCode})` : ''}`}</p>
                <div className="max-h-56 overflow-auto"><Rendering rendered={parseOutput(trial.output, view)} history={[]} /></div>
              </div>)}
            <div className="mt-3 flex items-center gap-2">
              {artifact && <button className="btn text-bad" onClick={() => setConfirming(true)}>Remove</button>}
              <span className="flex-1" />
              {mode === 'command' && <button className="btn" disabled={!command.trim() || busy} onClick={tryIt}>Try it</button>}
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn-primary" disabled={!ready || busy} onClick={save}>{artifact ? 'Save' : 'Make it'}</button>
            </div>
          </>)}
      </div>
      {confirming && artifact && (
        <div onClick={(event) => event.stopPropagation()}><ConfirmDialog title={`Remove ${artifact.title}?`} body="Its windows close; the command stops being run." confirmLabel="Remove" danger
                       onCancel={() => setConfirming(false)} onConfirm={() => act(() => api.deleteArtifact(artifact.id))} /></div>)}
    </div>)
}

/** An agent is asked at most every 15 minutes: each refresh is a paid turn. */
function EverySelect({ every, onChange, agent = false }: { every: number; onChange: (value: number) => void; agent?: boolean }) {
  const options = agent ? EVERY.filter(([value]) => !value || value >= 900) : EVERY
  const known = options.some(([value]) => value === every)
  return (
    <label className="text-[11px] text-ink-400">Refresh
      <select className="field mt-1" aria-label="Refresh" value={every} onChange={(event) => onChange(Number(event.target.value))}>
        {!known && <option value={every}>{every} s</option>}
        {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>)
}
