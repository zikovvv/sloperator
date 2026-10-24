import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { boxRect, stageHeight, STAGE_WIDTH, type Scene } from '../../../shared/scene.ts'
import { Markdown } from '../Markdown.tsx'
import { useEscape } from '../../lib/useEscape.ts'

export interface Deck { id: string; title: string; slides?: string[]; scene?: Scene }
export const FRAME_MS = 5200
const CHIP_TONES = ['map-chip-a', 'map-chip-b', 'map-chip-c']
const framesOf = (deck: Deck) => deck.scene?.frames.length ?? deck.slides!.length

/**
 * Presentations an agent put on the map, played one after another: markdown slides, or a scene whose
 * frames move things on one stage. Plays by itself; arrows step, space pauses, Esc leaves.
 */
export function Presentation({ decks, start = 0, onClose, onOpenFile }: {
  decks: Deck[]; start?: number; onClose: () => void; onOpenFile?: (path: string) => void
}) {
  useEscape(onClose)
  const [at, setAt] = useState({ deck: start, frame: 0 })
  // Plays by itself, unless the reader asked the system for less motion.
  const [playing, setPlaying] = useState(() => !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches))
  const [progress, setProgress] = useState(0)
  const deck = decks[at.deck]
  const count = framesOf(deck)
  const first = at.deck === 0 && at.frame === 0
  const last = at.deck === decks.length - 1 && at.frame === count - 1
  const step = (by: 1 | -1) => setAt((current) => {
    const frames = framesOf(decks[current.deck])
    if (by === 1) {
      if (current.frame < frames - 1) return { ...current, frame: current.frame + 1 }
      return current.deck < decks.length - 1 ? { deck: current.deck + 1, frame: 0 } : current
    }
    if (current.frame > 0) return { ...current, frame: current.frame - 1 }
    return current.deck > 0 ? { deck: current.deck - 1, frame: framesOf(decks[current.deck - 1]) - 1 } : current
  })
  // The clock: a frame's time runs out, the next one comes; at the very end it stops.
  useEffect(() => {
    setProgress(0)
    if (!playing) return
    if (last) { setPlaying(false); return }
    const began = Date.now()
    const timer = setInterval(() => {
      const done = Math.min(1, (Date.now() - began) / FRAME_MS)
      setProgress(done)
      if (done >= 1) { clearInterval(timer); step(1) }   // once: the next frame starts its own clock
    }, 100)
    return () => clearInterval(timer)
  }, [playing, at.deck, at.frame])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') step(1)
      else if (event.key === 'ArrowLeft') step(-1)
      else if (event.key === ' ') { event.preventDefault(); setPlaying((value) => !value) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [decks])   // eslint-disable-line react-hooks/exhaustive-deps
  const play = () => { if (last) { setAt({ deck: 0, frame: 0 }); setPlaying(true) } else setPlaying((value) => !value) }
  const frame = deck.scene?.frames[at.frame]
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm" onClick={onClose}
         role="dialog" aria-modal="true" aria-label={deck.title} data-testid="presentation">
      <div className="map-deck-window flex h-[88vh] w-[min(1180px,94vw)] flex-col rounded-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-2 border-b border-white/5 px-4 py-3">
          {decks.length > 1
            ? <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Presentations">
                {decks.map((entry, index) => (
                  <button key={entry.id} role="tab" aria-selected={index === at.deck} className="map-deck-tab"
                          onClick={() => setAt({ deck: index, frame: 0 })}>{index + 1}. {entry.title}</button>))}
              </div>
            : <h2 className="text-[17px] font-semibold">{deck.title}</h2>}
          <button className="icon-button ml-auto" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
          {frame
            ? <>
                <div key={`${at.deck}-${at.frame}`} className="map-frame-caption" data-testid="frame-caption">
                  <h3 className="text-[clamp(22px,3vw,36px)] font-semibold leading-tight"><Markdown text={frame.title} /></h3>
                  {frame.text && <div className="mt-2 max-w-[62ch] text-[clamp(16px,1.8vw,20px)] text-ink-300"><Markdown text={frame.text} onOpenFile={onOpenFile} /></div>}
                </div>
                <SceneStage key={deck.id} scene={deck.scene!} frame={at.frame} />
              </>
            : <div key={`${at.deck}-${at.frame}`} className="map-slide text-[17px]"><Markdown text={deck.slides![at.frame]} onOpenFile={onOpenFile} /></div>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-white/5 px-4 py-3">
          <button className="chip-button" aria-label="Previous frame" disabled={first} onClick={() => step(-1)}>← Back</button>
          <button className="btn-primary min-w-[92px]" aria-pressed={playing} onClick={play}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
          <button className="chip-button" aria-label="Next frame" disabled={last} onClick={() => step(1)}>Next →</button>
          <div className="mx-auto flex gap-1.5" role="tablist" aria-label="Frames">
            {Array.from({ length: count }, (_, index) => (
              <button key={index} role="tab" aria-selected={index === at.frame} aria-label={`Frame ${index + 1}`}
                      className={`map-frame-dot ${index < at.frame ? 'map-frame-dot-done' : ''}`} onClick={() => setAt({ ...at, frame: index })}>
                {index === at.frame && <span className="map-frame-dot-fill" style={{ width: `${progress * 100}%` }} />}
              </button>))}
          </div>
          <span className="font-mono text-[12px] text-ink-400">{at.frame + 1} / {count}</span>
        </div>
      </div>
    </div>
  )
}

type Rect = ReturnType<typeof boxRect>
/** Where a link leaves one box and enters the other: side to side when they stand apart, else top to bottom. */
function endsOf(a: Rect, b: Rect) {
  const sideways = b.x >= a.x + a.w || b.x + b.w <= a.x
  const p = sideways ? { x: b.x > a.x ? a.x + a.w : a.x, y: a.y + a.h / 2 } : { x: a.x + a.w / 2, y: b.y > a.y ? a.y + a.h : a.y }
  const q = sideways ? { x: b.x > a.x ? b.x : b.x + b.w, y: b.y + b.h / 2 } : { x: b.x + b.w / 2, y: b.y > a.y ? b.y : b.y + b.h }
  return { p, q, sideways }
}

/** One scene on one stage: boxes and links stay put, each frame changes what shows and where the chips are. */
export function SceneStage({ scene, frame }: { scene: Scene; frame: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const height = stageHeight(scene)
  useLayoutEffect(() => {
    const fit = () => setScale(wrap.current!.clientWidth / STAGE_WIDTH || 1)
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  const now = scene.frames[frame]
  const rectOf = (id: string) => boxRect(scene.boxes.find((box) => box.id === id)!)
  const chips = [...new Set(scene.frames.flatMap((entry) => Object.keys(entry.chips)))]
  return (
    <div ref={wrap} className="relative w-full" style={{ aspectRatio: `${STAGE_WIDTH} / ${height}` }} data-testid="scene">
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: STAGE_WIDTH, height, transform: `scale(${scale})` }}>
        <svg className="map-scene-links" width={STAGE_WIDTH} height={height}>
          {scene.links.map((link) => {
            const id = `${link.from}>${link.to}`
            const { p, q, sideways } = endsOf(rectOf(link.from), rectOf(link.to))
            const d = sideways ? `M ${p.x} ${p.y} C ${(p.x + q.x) / 2} ${p.y}, ${(p.x + q.x) / 2} ${q.y}, ${q.x} ${q.y}`
              : `M ${p.x} ${p.y} C ${p.x} ${(p.y + q.y) / 2}, ${q.x} ${(p.y + q.y) / 2}, ${q.x} ${q.y}`
            const drawn = now.links.includes(id)
            return (
              <g key={id} data-link={id} data-drawn={drawn}>
                <path d={d} pathLength={1} className="map-scene-line" style={{ strokeDashoffset: drawn ? 0 : 1 }} />
                {/* A drawn link never goes still: dashes run along it and a dot travels it, over and over. */}
                {drawn && <path d={d} className="map-scene-flow" />}
                {drawn && <circle r={5} className="map-scene-pulse"><animateMotion dur="1.8s" repeatCount="indefinite" path={d} /></circle>}
              </g>)
          })}
        </svg>
        {scene.boxes.map((box) => {
          const rect = boxRect(box)
          // The boxes on screen fire one after another in the order shown, then again: the sequence stays visible.
          const order = now.show.indexOf(box.id)
          const mark = now.marks[box.id]
          const detail = now.changed[box.id] ?? box.detail
          return (
            <div key={box.id} data-box={box.id}
                 className={`map-scene-box ${now.show.includes(box.id) ? 'map-scene-box-on' : ''} ${now.focus === box.id ? 'map-scene-focus' : ''} ${mark ? `map-scene-${mark}` : ''} ${now.changed[box.id] ? 'map-scene-changed' : ''}`}
                 style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, '--fire-i': order, '--fire-n': now.show.length } as CSSProperties}>
              {box.kicker && <div className="map-scene-kicker">{box.kicker}</div>}
              <div className="map-scene-title">{box.title}</div>
              {detail && <div className="map-scene-detail">{detail}</div>}
              {mark && <span className="map-scene-mark">{{ ok: '✓', bad: '✕', warn: '!' }[mark]}</span>}
            </div>)
        })}
        {/* Labels go over the boxes, so a short link between neighbours still says what it is. */}
        <svg className="map-scene-links" width={STAGE_WIDTH} height={height}>
          {scene.links.filter((link) => link.label && now.links.includes(`${link.from}>${link.to}`)).map((link) => {
            const a = rectOf(link.from), b = rectOf(link.to)
            const { p, q, sideways } = endsOf(a, b)
            // Clear of the boxes' text: above both boxes for a link side to side, beside the line for one top to bottom.
            const at = sideways ? { x: (p.x + q.x) / 2, y: Math.min(a.y, b.y) - 8, anchor: 'middle' as const } : { x: p.x + 10, y: (p.y + q.y) / 2 + 5, anchor: 'start' as const }
            return <text key={`${link.from}>${link.to}`} data-label={`${link.from}>${link.to}`} x={at.x} y={at.y} textAnchor={at.anchor} className="map-scene-label">{link.label}</text>
          })}
        </svg>
        {chips.map((chip, index) => {
          const home = now.chips[chip]
          const rect = home ? rectOf(home) : null
          // A chip that came from another box replays that trip on a loop; one that stayed sits and breathes.
          const came = scene.frames[frame - 1]?.chips[chip]
          const from = rect && came && came !== home ? rectOf(came) : null
          const spot = (at: typeof rect) => `translate(${at!.x + at!.w / 2 - 60}px, ${at!.y - 16}px)`   // over the middle: clear of the kicker and the mark
          return (
            <div key={`${chip}-${frame}`} data-chip={chip} data-travels={!!from}
                 className={`map-scene-chip ${CHIP_TONES[index % CHIP_TONES.length]} ${rect ? 'map-scene-chip-on' : ''} ${from ? 'map-scene-chip-travel' : rect ? 'map-scene-chip-rest' : ''}`}
                 style={rect ? { transform: spot(rect), ...(from ? { '--chip-from': spot(from), '--chip-to': spot(rect) } : {}) } as CSSProperties : undefined}>{chip}</div>)
        })}
      </div>
    </div>
  )
}
