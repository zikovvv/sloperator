import { limitNote } from '../../../shared/githubLimit.ts'
import { artifactName } from '../../../shared/quotes.ts'
import { useEffect, useState } from 'react'
import { parseOutput, type Rendered } from '../../../shared/artifactView.ts'
import type { Artifact } from '../../../shared/spaces.ts'
import { api } from '../../lib/api.ts'
import { reportError } from '../../lib/toast.ts'
import { Markdown } from '../Markdown.tsx'

/** How often an artifact on screen asks the server; the server runs the command only when it is due. */
export const LOOK_MS = 3000
const COLORS = ['#e08a45', '#6aa2dc', '#6fbf73', '#b98be0', '#e5c07b', '#56b6c2']

export function since(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`
  return `${Math.round(seconds / 3600)}h ago`
}

const short = (value: number) => (Math.abs(value) >= 1000 ? value.toLocaleString('en-US', { maximumFractionDigits: 0 }) : String(Math.round(value * 1000) / 1000))

/** Lines over a shared scale, drawn to the box they are given; the extremes are labelled, nothing else. */
export function Chart({ series, x, height = 160 }: { series: Array<{ name: string; points: Array<[number, number]> }>; x: string; height?: number }) {
  const all = series.flatMap((line) => line.points)
  const xs = all.map(([px]) => px), ys = all.map(([, py]) => py)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const W = 400, H = height
  const sx = (value: number) => 8 + ((value - x0) / (x1 - x0 || 1)) * (W - 16)
  const sy = (value: number) => H - 18 - ((value - y0) / (y1 - y0 || 1)) * (H - 32)
  return (
    <div className="spaces-chart" data-kind="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${series.map((line) => line.name).join(', ')} by ${x}`}>
        {series.map((line, index) => (
          <polyline key={line.name} fill="none" stroke={COLORS[index % COLORS.length]} strokeWidth={2} vectorEffect="non-scaling-stroke"
                    points={line.points.map(([px, py]) => `${sx(px)},${sy(py)}`).join(' ')} />))}
      </svg>
      <div className="spaces-chart-scale"><span>{short(y1)}</span><span>{short(y0)}</span></div>
      <div className="spaces-chart-legend">
        {series.map((line, index) => (
          <span key={line.name}><i style={{ background: COLORS[index % COLORS.length] }} />{line.name} <b>{short(line.points.at(-1)![1])}</b></span>))}
        <span className="text-ink-500">{x} {short(x0)}–{short(x1)}</span>
      </div>
    </div>)
}

/** Draws what an artifact printed: a table, key/values, a chart, a big number with its trend, text, markdown or a page. */
export function Rendering({ rendered, history }: { rendered: Rendered; history: Array<[number, number]> }) {
  switch (rendered.kind) {
    case 'empty': return <p className="p-3 text-ink-500">Nothing yet.</p>
    case 'table':
      return (
        <div className="spaces-table" data-kind="table">
          <table>
            <thead><tr>{rendered.columns.map((column, index) => <th key={index}>{column}</th>)}</tr></thead>
            <tbody>{rendered.rows.map((row, index) => <tr key={index}>{row.map((value, cell) => <td key={cell} className={/^-?[\d.,$%]+$/.test(value) ? 'text-right font-mono' : ''}>{value}</td>)}</tr>)}</tbody>
          </table>
          <p className="spaces-table-count">{rendered.rows.length} {rendered.rows.length === 1 ? 'row' : 'rows'}</p>
        </div>)
    case 'kv':
      return <dl className="spaces-kv" data-kind="kv">{rendered.pairs.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    case 'chart': return <Chart series={rendered.series} x={rendered.x} />
    case 'number':
      return (
        <div className="spaces-number" data-kind="number">
          <b>{short(rendered.value)}</b>{rendered.label && <span>{rendered.label}</span>}
          {history.length > 1 && <Chart series={[{ name: 'over time', points: history.map(([at, value]) => [at / 1000, value]) }]} x="time" height={70} />}
        </div>)
    case 'markdown': return <div className="p-3 text-[13px]" data-kind="markdown"><Markdown text={rendered.text} /></div>
    // Its own document with no access to the app: scripts run, but only inside the frame.
    case 'html': return <iframe className="h-full w-full bg-[#fff]" title="Artifact page" sandbox="allow-scripts" srcDoc={rendered.html} data-kind="html" />
    default: return <pre className="spaces-text" data-kind="text">{rendered.text}</pre>
  }
}

/** A live artifact: asks the server every few seconds while it is on screen, so a due command runs while someone looks. */
export function ArtifactWindow({ artifact, onEdit, onQuote, looking = true }: { artifact: Artifact; onEdit: () => void; onQuote: (at: { x: number; y: number }) => void; looking?: boolean }) {
  const [running, setRunning] = useState(false)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    let active = true
    // A hidden page is nobody looking: nothing is run for it.
    const look = () => { if (document.hidden || !looking) return; setNow(Date.now()); void api.artifact(artifact.id).then((reply) => { if (active) setRunning(reply.refreshing) }).catch(() => {}) }
    look()
    const timer = setInterval(look, LOOK_MS)
    return () => { active = false; clearInterval(timer) }
  }, [artifact.id, looking])
  const source = artifact.command ? artifact.last?.output ?? '' : artifact.content
  const rendered = parseOutput(source, artifact.view)
  const runNow = () => { setRunning(true); void api.runArtifact(artifact.id).catch(reportError).finally(() => setRunning(false)) }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="artifact-window">
      <div className="spaces-artifact-bar">
        <span className={`h-1.5 w-1.5 rounded-full ${running ? 'dot-running bg-accent' : artifact.last?.until ? 'bg-warn' : artifact.last && !artifact.last.ok ? 'bg-bad' : 'bg-ok'}`} />
        <span className="truncate" title={artifact.command ?? artifact.description}>
          {running ? 'running…' : artifact.command ? (artifact.last ? `${since(artifact.last.at, now)}${artifact.every ? ` · every ${artifact.every}s` : ' · on request'}` : 'not run yet') : `written by an agent · ${since(artifact.updatedAt, now)}`}
        </span>
        <button className="chip-button ml-auto" onClick={runNow} title={artifact.command ? 'Run the command now' : 'Ask its watcher to refresh it'}>Refresh</button>
        <button className="chip-button" aria-haspopup="menu" title="Quote what it shows now in a session's next message"
                onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); onQuote({ x: box.left, y: box.bottom + 4 }) }}>Quote</button>
        <button className="chip-button" onClick={onEdit}>Edit</button>
      </div>
      {artifact.last?.until ? <p className="spaces-artifact-limit">{limitNote(artifact.last.until, now)}.{artifact.last.output && ' Below is the last answer.'}</p>
        : artifact.last && !artifact.last.ok && <p className="spaces-artifact-error">Last run failed{artifact.last.exitCode !== null ? ` (exit ${artifact.last.exitCode})` : ''}.</p>}
      <div className="min-h-0 flex-1 overflow-auto" data-scroll data-quote-label={artifactName(artifact)}><Rendering rendered={rendered} history={artifact.history} /></div>
    </div>)
}
