/**
 * An animated explanation an agent puts on the map: boxes on a grid, links between them, and frames
 * that reveal, draw, mark and move things. One scene stays on stage while its frames change it, and
 * every frame keeps moving on a loop: what flows where can be read at any moment, not only once.
 */
export type Mark = 'ok' | 'bad' | 'warn'
export interface SceneBox { id: string; col: number; row: number; span: number; kicker: string; title: string; detail: string }
export interface SceneLink { from: string; to: string; label: string }
export interface SceneFrame {
  title: string; text: string
  show: string[]
  /** Links drawn, as "from>to". */
  links: string[]
  marks: Record<string, Mark>
  /** A box's detail line, changed in this frame. */
  changed: Record<string, string>
  focus: string | null
  /** Named chips and the box each sits on: a chip that changes box travels there, again and again. */
  chips: Record<string, string>
}
export interface Scene { boxes: SceneBox[]; links: SceneLink[]; frames: SceneFrame[] }

export const COLUMNS = 4
export const STAGE_WIDTH = 1000
const CELL = { w: 244, h: 160, pad: 24, box: 128 }
const MARKS: Mark[] = ['ok', 'bad', 'warn']

/** Where a box sits on the stage. */
export function boxRect(box: Pick<SceneBox, 'col' | 'row' | 'span'>) {
  return { x: CELL.pad + box.col * CELL.w, y: CELL.pad + box.row * CELL.h, w: box.span * CELL.w - CELL.pad, h: CELL.box }
}
export const stageHeight = (scene: Scene) => CELL.pad + (Math.max(...scene.boxes.map((box) => box.row)) + 1) * CELL.h

const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const list = (value: unknown) => (Array.isArray(value) ? value : [])
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})

/** Reads a scene as an agent wrote it, or says exactly what to fix. */
export function parseScene(raw: unknown): Scene {
  const input = record(raw)
  const boxes = list(input.boxes).map((entry, index): SceneBox => {
    const box = record(entry)
    const id = text(box.id)
    if (!id) throw new Error(`Box ${index + 1} needs an id`)
    const col = Number(box.col), row = Number(box.row), span = box.span === undefined ? 1 : Number(box.span)
    if (!Number.isInteger(col) || col < 0 || !Number.isInteger(span) || span < 1 || col + span > COLUMNS) {
      throw new Error(`Box "${id}": col is 0 to ${COLUMNS - 1} and col + span is at most ${COLUMNS}`)
    }
    if (!Number.isInteger(row) || row < 0 || row > 5) throw new Error(`Box "${id}": row is 0 to 5`)
    const title = text(box.title)
    if (!title) throw new Error(`Box "${id}" needs a title`)
    return { id, col, row, span, kicker: text(box.kicker), title, detail: text(box.detail) }
  })
  if (!boxes.length) throw new Error('A scene needs boxes')
  const ids = new Set<string>()
  for (const box of boxes) {
    if (ids.has(box.id)) throw new Error(`Two boxes are called "${box.id}"`)
    ids.add(box.id)
  }
  const known = (id: string, where: string) => { if (!ids.has(id)) throw new Error(`${where} names "${id}", which is not a box`); return id }
  const links = list(input.links).map((entry): SceneLink => {
    const link = record(entry)
    return { from: known(text(link.from), 'A link'), to: known(text(link.to), 'A link'), label: text(link.label) }
  })
  const linkIDs = new Set(links.map((link) => `${link.from}>${link.to}`))
  const frames = list(input.frames).map((entry, index): SceneFrame => {
    const frame = record(entry)
    const where = `Frame ${index + 1}`
    const title = text(frame.title)
    if (!title) throw new Error(`${where} needs a title`)
    const marks: Record<string, Mark> = {}
    for (const [id, mark] of Object.entries(record(frame.marks))) {
      if (!MARKS.includes(mark as Mark)) throw new Error(`${where}: a mark is ok, bad or warn`)
      marks[known(id, where)] = mark as Mark
    }
    const drawn = list(frame.links).map((id) => {
      if (!linkIDs.has(String(id))) throw new Error(`${where} draws "${String(id)}", which is not a link (write it as from>to)`)
      return String(id)
    })
    return {
      title, text: text(frame.text),
      show: list(frame.show).map((id) => known(String(id), where)),
      links: drawn, marks,
      changed: Object.fromEntries(Object.entries(record(frame.changed)).map(([id, value]) => [known(id, where), text(value)])),
      focus: frame.focus === undefined || frame.focus === null ? null : known(String(frame.focus), where),
      chips: Object.fromEntries(Object.entries(record(frame.chips)).map(([chip, id]) => [chip, known(String(id), where)])),
    }
  })
  if (!frames.length) throw new Error('A scene needs frames')
  return { boxes, links, frames }
}
