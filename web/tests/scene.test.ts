import { describe, expect, it } from 'vitest'
import { boxRect, parseScene, stageHeight } from '../shared/scene.ts'

const good = {
  boxes: [{ id: 'tf', col: 0, row: 0, title: 'Terraform', kicker: 'Resource', detail: 'makes it' }, { id: 'sm', col: 2, row: 1, span: 2, title: 'Secrets' }],
  links: [{ from: 'tf', to: 'sm', label: 'copied to' }, { from: 'sm', to: 'tf' }],
  frames: [
    { title: 'Made once', show: ['tf'], chips: { 'password A': 'tf' }, focus: 'tf' },
    { title: 'Copied', text: ' then stored ', show: ['tf', 'sm'], links: ['tf>sm'], marks: { sm: 'ok' }, changed: { sm: 'holds A' }, flow: true, focus: null },
  ],
}

describe('a scene as an agent writes it', () => {
  it('fills what was left out and keeps what was given', () => {
    const scene = parseScene(good)
    expect(scene.boxes[0]).toEqual({ id: 'tf', col: 0, row: 0, span: 1, kicker: 'Resource', title: 'Terraform', detail: 'makes it' })
    expect(scene.boxes[1]).toMatchObject({ span: 2, kicker: '', detail: '' })
    expect(scene.links).toEqual([{ from: 'tf', to: 'sm', label: 'copied to' }, { from: 'sm', to: 'tf', label: '' }])
    expect(scene.frames[0]).toEqual({ title: 'Made once', text: '', show: ['tf'], links: [], marks: {}, changed: {}, focus: 'tf', chips: { 'password A': 'tf' }, flow: false })
    expect(scene.frames[1]).toMatchObject({ text: 'then stored', links: ['tf>sm'], marks: { sm: 'ok' }, changed: { sm: 'holds A' }, flow: true, focus: null })
    expect(parseScene({ ...good, links: undefined, frames: [good.frames[0]] }).links).toEqual([])
  })

  it('says exactly what to fix', () => {
    const bad = (patch: Record<string, unknown>) => () => parseScene({ ...good, ...patch })
    const box = (fields: Record<string, unknown>) => bad({ boxes: [{ id: 'tf', col: 0, row: 0, title: 'T', ...fields }] })
    const frame = (fields: Record<string, unknown>) => bad({ frames: [{ title: 'F', show: [], ...fields }] })
    expect(() => parseScene(null)).toThrow('A scene needs boxes')
    expect(bad({ boxes: [] })).toThrow('A scene needs boxes')
    expect(bad({ boxes: [{ col: 0, row: 0, title: 'x' }] })).toThrow('Box 1 needs an id')
    expect(box({ col: 4 })).toThrow('Box "tf": col is 0 to 3')
    expect(box({ col: 3, span: 2 })).toThrow('col + span is at most 4')
    expect(box({ span: 0 })).toThrow('col + span')
    expect(box({ col: 1.5 })).toThrow('col is 0 to 3')
    expect(box({ row: 6 })).toThrow('Box "tf": row is 0 to 5')
    expect(box({ row: -1 })).toThrow('row is 0 to 5')
    expect(box({ title: ' ' })).toThrow('Box "tf" needs a title')
    expect(bad({ boxes: [good.boxes[0], good.boxes[0]] })).toThrow('Two boxes are called "tf"')
    expect(bad({ links: [{ from: 'tf', to: 'nope' }] })).toThrow('A link names "nope", which is not a box')
    expect(bad({ frames: [] })).toThrow('A scene needs frames')
    expect(frame({ title: '' })).toThrow('Frame 1 needs a title')
    expect(frame({ show: ['ghost'] })).toThrow('Frame 1 names "ghost", which is not a box')
    expect(frame({ marks: { tf: 'great' } })).toThrow('Frame 1: a mark is ok, bad or warn')
    expect(frame({ marks: { ghost: 'ok' } })).toThrow('names "ghost"')
    expect(frame({ links: ['tf-sm'] })).toThrow('Frame 1 draws "tf-sm", which is not a link (write it as from>to)')
    expect(frame({ changed: { ghost: 'x' } })).toThrow('names "ghost"')
    expect(frame({ focus: 'ghost' })).toThrow('names "ghost"')
    expect(frame({ chips: { A: 'ghost' } })).toThrow('names "ghost"')
  })

  it('places boxes on a four-column grid and is as tall as its lowest row', () => {
    expect(boxRect({ col: 0, row: 0, span: 1 })).toEqual({ x: 24, y: 24, w: 220, h: 128 })
    expect(boxRect({ col: 3, row: 2, span: 1 })).toEqual({ x: 756, y: 344, w: 220, h: 128 })   // right edge at 976 of 1000
    expect(boxRect({ col: 1, row: 0, span: 3 }).w).toBe(708)
    expect(stageHeight(parseScene(good))).toBe(24 + 2 * 160)
  })
})
