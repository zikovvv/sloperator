import type { ArtifactView } from './spaces.ts'

/** What an artifact's output is drawn as. */
export type Rendered =
  | { kind: 'empty' }
  | { kind: 'table'; columns: string[]; rows: string[][] }
  | { kind: 'kv'; pairs: Array<[string, string]> }
  | { kind: 'chart'; x: string; series: Array<{ name: string; points: Array<[number, number]> }> }
  | { kind: 'number'; value: number; label: string }
  | { kind: 'text'; text: string }
  | { kind: 'markdown'; text: string }
  | { kind: 'html'; html: string }

const NUMBER = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i
const cell = (value: unknown) => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value))
const json = (text: string): { ok: true; value: unknown } | { ok: false } => {
  try { return { ok: true, value: JSON.parse(text) } } catch { return { ok: false } }
}
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Columns split on tabs, pipes, commas (CSV) or runs of two or more spaces, as CLIs print them; failing those, on any space. */
function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  if (trimmed.includes('\t')) return trimmed.split('\t').map((part) => part.trim())
  if (trimmed.includes('|')) return trimmed.split('|').map((part) => part.trim())
  if (trimmed.includes(',')) return trimmed.split(',').map((part) => part.trim())
  const wide = trimmed.split(/\s{2,}/)
  return wide.length > 1 ? wide : trimmed.split(/\s+/)
}

function textTable(lines: string[]): Rendered | null {
  const rows = lines.filter((line) => !/^[\s|:+-]+$/.test(line)).map(splitRow)
  if (rows.length < 2 || rows[0].length < 2 || rows.some((row) => row.length !== rows[0].length)) return null
  return { kind: 'table', columns: rows[0], rows: rows.slice(1) }
}

function numericSeries(lines: string[], header: string[] | null): Rendered | null {
  const rows = lines.map((line) => line.trim().split(/[\s,]+/))
  if (rows.length < 2 || rows[0].length < 2 || rows.some((row) => row.length !== rows[0].length || !row.every((part) => NUMBER.test(part)))) return null
  if (header && header.length !== rows[0].length) return null
  const names = header ?? rows[0].map((_, index) => (index ? `series ${index}` : 'x'))
  return {
    kind: 'chart', x: names[0],
    series: names.slice(1).map((name, index) => ({ name, points: rows.map((row) => [Number(row[0]), Number(row[index + 1])] as [number, number]) })),
  }
}

function recordsChart(records: Array<Record<string, unknown>>): Rendered | null {
  const keys = Object.keys(records[0] ?? {})
  if (records.length < 2 || keys.length < 2 || !records.every((record) => keys.every((key) => typeof record[key] === 'number'))) return null
  return { kind: 'chart', x: keys[0], series: keys.slice(1).map((name) => ({ name, points: records.map((record) => [record[keys[0]] as number, record[name] as number] as [number, number]) })) }
}

function fromJSON(value: unknown): Rendered {
  if (typeof value === 'number') return { kind: 'number', value, label: '' }
  if (Array.isArray(value)) {
    if (!value.length) return { kind: 'empty' }
    if (value.every((entry) => typeof entry === 'number')) return { kind: 'chart', x: 'n', series: [{ name: 'value', points: value.map((entry, index) => [index, entry] as [number, number]) }] }
    if (value.every(isRecord)) {
      const columns = [...new Set(value.flatMap((entry) => Object.keys(entry)))]
      return { kind: 'table', columns, rows: value.map((entry) => columns.map((column) => cell(entry[column]))) }
    }
    if (value.every(Array.isArray)) {
      const [head, ...rest] = value as unknown[][]
      return { kind: 'table', columns: head.map(cell), rows: rest.map((row) => row.map(cell)) }
    }
    return { kind: 'text', text: value.map(cell).join('\n') }
  }
  if (isRecord(value)) {
    if (typeof value.value === 'number' && Object.keys(value).every((key) => key === 'value' || key === 'label')) {
      return { kind: 'number', value: value.value, label: cell(value.label) }
    }
    return { kind: 'kv', pairs: Object.entries(value).map(([key, entry]) => [key, cell(entry)]) }
  }
  return { kind: 'text', text: cell(value) }
}

/** The one number an output stands for, if it is one: `42`, `{"value": 42}`, or a line ending in a number. */
export function numberOf(output: string): number | null {
  const text = output.trim()
  if (!text) return null
  const parsed = json(text)
  if (parsed.ok) {
    if (typeof parsed.value === 'number') return parsed.value
    if (isRecord(parsed.value) && typeof parsed.value.value === 'number') return parsed.value.value
    return null
  }
  if (text.includes('\n')) return null
  const match = text.match(/(-?\d+(?:\.\d+)?)\s*[A-Za-z%$€£/]*$/)
  return match ? Number(match[1]) : null
}

/** Draws output as asked, or, for `auto`, as what it looks like: JSON, a table, columns of numbers, one number, or text. */
export function parseOutput(output: string, view: ArtifactView): Rendered {
  const text = output.replace(/\s+$/, '')
  if (view === 'markdown') return { kind: 'markdown', text }
  if (view === 'html') return { kind: 'html', html: text }
  if (!text.trim()) return { kind: 'empty' }
  if (view === 'text') return { kind: 'text', text }
  const parsed = json(text.trim())
  const lines = text.split('\n').filter((line) => line.trim())
  if (view === 'number') {
    const value = numberOf(text) ?? Number(text.match(/-?\d+(?:\.\d+)?/)?.[0] ?? NaN)
    return Number.isNaN(value) ? { kind: 'text', text } : { kind: 'number', value, label: '' }
  }
  if (view === 'chart') {
    if (parsed.ok && Array.isArray(parsed.value)) {
      const drawn = parsed.value.every(isRecord) ? recordsChart(parsed.value) : fromJSON(parsed.value)
      if (drawn?.kind === 'chart') return drawn
    }
    return numericSeries(lines, null) ?? numericSeries(lines.slice(1), splitRow(lines[0])) ?? { kind: 'text', text }
  }
  if (view === 'table') {
    if (parsed.ok) { const drawn = fromJSON(parsed.value); if (drawn.kind === 'table') return drawn }
    return textTable(lines) ?? { kind: 'text', text }
  }
  if (parsed.ok) return fromJSON(parsed.value)
  // Named columns of numbers are a chart once there are enough rows to make a line; a few are a table.
  const named = lines.length > 5 ? numericSeries(lines.slice(1), splitRow(lines[0])) : null
  return numericSeries(lines, null) ?? named ?? textTable(lines) ?? { kind: 'text', text }
}
