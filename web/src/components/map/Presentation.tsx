import { useEffect, useState } from 'react'
import { Markdown } from '../Markdown.tsx'
import { useEscape } from '../../lib/useEscape.ts'

/** A presentation an agent put on the map: one markdown slide at a time, arrows to move, Esc to leave. */
export function Presentation({ title, slides, onClose, onOpenFile }: {
  title: string; slides: string[]; onClose: () => void; onOpenFile?: (path: string) => void
}) {
  useEscape(onClose)
  const [index, setIndex] = useState(0)
  const last = slides.length - 1
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' || event.key === ' ') setIndex((current) => Math.min(last, current + 1))
      if (event.key === 'ArrowLeft') setIndex((current) => Math.max(0, current - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [last])
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-sm" onClick={onClose}
         role="dialog" aria-modal="true" aria-label={title} data-testid="presentation">
      <div className="map-glass flex h-[80vh] w-[min(1100px,92vw)] flex-col rounded-2xl p-6" onClick={(event) => event.stopPropagation()}>
        <div className="mb-4 flex items-center gap-3">
          <h2 className="text-[16px] font-semibold">{title}</h2>
          <span className="text-[12px] text-ink-400">{index + 1} / {slides.length}</span>
          <button className="icon-button ml-auto" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        <div key={index} className="map-slide min-h-0 flex-1 overflow-y-auto text-[15px]">
          <Markdown text={slides[index]} onOpenFile={onOpenFile} />
        </div>
        <div className="mt-4 flex items-center justify-between">
          <button className="chip-button" aria-label="Previous slide" disabled={index === 0} onClick={() => setIndex(index - 1)}>← Previous</button>
          <div className="flex gap-1.5" role="tablist" aria-label="Slides">
            {slides.map((_, slide) => (
              <button key={slide} role="tab" aria-selected={slide === index} aria-label={`Slide ${slide + 1}`}
                      className={`h-1.5 w-6 rounded-full transition-colors ${slide === index ? 'bg-accent' : 'bg-ink-600 hover:bg-ink-500'}`}
                      onClick={() => setIndex(slide)} />))}
          </div>
          <button className="chip-button" aria-label="Next slide" disabled={index === last} onClick={() => setIndex(index + 1)}>Next →</button>
        </div>
      </div>
    </div>
  )
}
