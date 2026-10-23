// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseScene } from '../../shared/scene.ts'
import { FRAME_MS, Presentation, type Deck } from '../../src/components/map/Presentation.tsx'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

const scene = parseScene({
  boxes: [{ id: 'tf', col: 0, row: 0, kicker: 'Resource', title: 'Terraform', detail: 'makes it' }, { id: 'sm', col: 2, row: 0, title: 'Secrets', detail: 'empty' },
          { id: 'low', col: 1, row: 2, title: 'Below' }, { id: 'left', col: 0, row: 2, title: 'Left' }],
  links: [{ from: 'tf', to: 'sm', label: 'copied to' }, { from: 'tf', to: 'low' }, { from: 'low', to: 'tf' }, { from: 'low', to: 'left' },
          { from: 'sm', to: 'tf' }, { from: 'tf', to: 'left', label: 'down' }, { from: 'left', to: 'tf' }],   // right, left, down and up
  frames: [
    { title: 'Made **once**', show: ['tf'], chips: { 'password A': 'tf' }, focus: 'tf' },
    { title: 'Copied', text: 'into `acme/dev`', show: ['tf', 'sm'], links: ['tf>sm'], marks: { sm: 'ok' }, changed: { sm: 'holds A' }, chips: { 'password A': 'sm', 'password B': 'tf' } },
    { title: 'All of it', show: ['tf', 'sm', 'low', 'left'], links: ['tf>sm', 'tf>low', 'low>tf', 'low>left', 'tf>left'], marks: { low: 'bad', left: 'warn' } },
  ],
})
const decks: Deck[] = [
  { id: 'p1', title: 'Where it is made', scene },
  { id: 'p2', title: 'Notes', slides: ['# First slide', '# Second slide'] },
]
const tick = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms) }) }
const box = (id: string) => document.querySelector(`[data-box="${id}"]`) as HTMLElement
const chip = (name: string) => document.querySelector(`[data-chip="${name}"]`) as HTMLElement
const link = (id: string) => document.querySelector(`[data-link="${id}"]`) as SVGGElement

describe('a scene', () => {
  it('reveals, draws, marks and moves things frame by frame, by itself', async () => {
    render(<Presentation decks={[decks[0]]} onClose={() => {}} />)
    expect(screen.getByTestId('frame-caption').textContent).toBe('Made once')
    expect(box('tf').className).toContain('map-scene-box-on'); expect(box('tf').className).toContain('map-scene-focus')
    expect(box('sm').className).not.toContain('map-scene-box-on')
    expect(box('tf').textContent).toBe('ResourceTerraformmakes it'); expect(box('low').textContent).toBe('Below')
    expect(chip('password A').className).toContain('map-scene-chip-on'); expect(chip('password A').style.transform).toBe('translate(74px, 8px)')
    expect(chip('password B').className).not.toContain('map-scene-chip-on')
    expect(chip('password A').className).toContain('map-scene-chip-rest')   // the first frame: nowhere to come from
    expect(link('tf>sm').dataset.drawn).toBe('false')
    expect(screen.getByRole('heading', { name: 'Where it is made' })).toBeTruthy()   // one deck: its title, no tabs
    await tick(FRAME_MS + 200)
    expect(screen.getByTestId('frame-caption').textContent).toBe('Copiedinto acme/dev')
    expect(link('tf>sm').dataset.drawn).toBe('true')
    // Nothing is a one-off: the drawn link keeps running dashes and a dot that travels it forever.
    expect(link('tf>sm').querySelectorAll('path')).toHaveLength(2)
    expect(link('tf>sm').querySelector('animateMotion')!.getAttribute('repeatCount')).toBe('indefinite')
    expect(link('tf>low').querySelector('circle')).toBeNull()   // an undrawn link stays quiet
    // The boxes on screen fire in the order shown, and the chip that moved replays its trip.
    expect(box('sm').style.getPropertyValue('--fire-i')).toBe('1'); expect(box('sm').style.getPropertyValue('--fire-n')).toBe('2')
    expect(chip('password A').className).toContain('map-scene-chip-travel'); expect(chip('password A').dataset.travels).toBe('true')
    expect(chip('password A').style.getPropertyValue('--chip-from')).toBe('translate(74px, 8px)')
    expect(chip('password A').style.getPropertyValue('--chip-to')).toBe('translate(562px, 8px)')
    expect(chip('password B').className).toContain('map-scene-chip-rest')   // new here: it sits and breathes
    expect(document.querySelector('[data-label="tf>sm"]')!.textContent).toBe('copied to')   // drawn over the boxes
    expect(document.querySelector('[data-label="tf>sm"]')!.getAttribute('y')).toBe('16')   // above the two boxes, clear of their titles
    expect(document.querySelector('[data-label="tf>low"]')).toBeNull()   // no label, no text
    expect(box('sm').className).toContain('map-scene-ok'); expect(box('sm').className).toContain('map-scene-changed')
    expect(box('sm').textContent).toBe('Secretsholds A✓')
    expect(chip('password A').style.transform).toBe('translate(562px, 8px)')   // travelled to Secrets
    expect(chip('password B').className).toContain('map-scene-chip-on')
    await tick(FRAME_MS + 200)
    expect(screen.getByText('3 / 3')).toBeTruthy()
    expect(link('low>left').dataset.drawn).toBe('true'); expect(link('low>left').querySelectorAll('path')).toHaveLength(2)   // every drawn link flows
    const path = (id: string) => link(id).querySelector('path')!.getAttribute('d')
    expect(path('tf>sm')).toBe('M 244 88 C 378 88, 378 88, 512 88')   // out of the right edge, into the left
    expect(path('sm>tf')).toBe('M 512 88 C 378 88, 378 88, 244 88')   // and the other way
    expect(path('tf>left')).toBe('M 134 152 C 134 248, 134 248, 134 344')   // straight down, bottom to top
    expect(path('left>tf')).toBe('M 134 344 C 134 248, 134 248, 134 152')   // and up
    expect(document.querySelector('[data-label="tf>left"]')!.getAttribute('x')).toBe('144')   // a label beside a vertical line
    expect(box('low').textContent).toBe('Below✕'); expect(box('left').className).toContain('map-scene-warn')
    expect(screen.getByRole('button', { name: '▶ Play' })).toBeTruthy()   // the end: it stopped
    await tick(FRAME_MS * 2)
    expect(screen.getByText('3 / 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '▶ Play' }))   // from the end, Play starts over
    expect(screen.getByText('1 / 3')).toBeTruthy()
    expect(screen.getByRole('button', { name: '❚❚ Pause' })).toBeTruthy()
  })
})

describe('the player', () => {
  it('steps with the buttons, the dots and the keys, pauses, and plays a group of decks as tabs', async () => {
    const onClose = vi.fn()
    render(<Presentation decks={decks} start={1} onClose={onClose} />)
    const tabs = within(screen.getByRole('tablist', { name: 'Presentations' })).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['1. Where it is made', '2. Notes'])
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('presentation').textContent).toContain('First slide')
    await tick(FRAME_MS / 2)
    expect((document.querySelector('.map-frame-dot-fill') as HTMLElement).style.width).toMatch(/^[4-5]\d/)   // half way through the frame
    fireEvent.keyDown(window, { key: ' ' })   // pause
    expect(screen.getByRole('button', { name: '▶ Play' })).toBeTruthy()
    await tick(FRAME_MS * 2)
    expect(screen.getByTestId('presentation').textContent).toContain('First slide')   // held
    fireEvent.click(screen.getByRole('button', { name: 'Next frame' }))
    expect(screen.getByTestId('presentation').textContent).toContain('Second slide')
    expect((screen.getByRole('button', { name: 'Next frame' }) as HTMLButtonElement).disabled).toBe(true)   // the very end
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('2 / 2')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'ArrowLeft' }); fireEvent.keyDown(window, { key: 'ArrowLeft' })   // back across into the first deck's last frame
    expect(screen.getByText('3 / 3')).toBeTruthy()
    expect(screen.getByTestId('frame-caption').textContent).toBe('All of it')
    fireEvent.click(screen.getByRole('tab', { name: 'Frame 1' }))
    expect(screen.getByTestId('frame-caption').textContent).toBe('Made once')
    expect((screen.getByRole('button', { name: 'Previous frame' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous frame' }))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })   // nothing before the first frame
    expect(screen.getByText('1 / 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next frame' })); fireEvent.click(screen.getByRole('button', { name: 'Next frame' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next frame' }))   // over into the next deck
    expect(screen.getByTestId('presentation').textContent).toContain('First slide')
    fireEvent.click(screen.getByRole('button', { name: 'Previous frame' }))   // and back
    expect(screen.getByText('3 / 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: '2. Notes' }))
    expect(screen.getByText('1 / 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '▶ Play' }))
    await tick(FRAME_MS + 200)
    expect(screen.getByText('2 / 2')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'a' })   // other keys are not the player's
    fireEvent.click(screen.getByTestId('presentation').firstElementChild!)   // the window itself keeps it open
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByTestId('presentation'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('waits to be played when the reader asked for less motion, and fits its stage to its width', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500)
    render(<Presentation decks={[decks[0]]} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: '▶ Play' })).toBeTruthy()
    await tick(FRAME_MS * 2)
    expect(screen.getByText('1 / 3')).toBeTruthy()
    expect((screen.getByTestId('scene').firstElementChild as HTMLElement).style.transform).toBe('scale(0.5)')
    width.mockReturnValue(1000)
    act(() => { window.dispatchEvent(new Event('resize')) })
    expect((screen.getByTestId('scene').firstElementChild as HTMLElement).style.transform).toBe('scale(1)')
    width.mockRestore()
  })
})
