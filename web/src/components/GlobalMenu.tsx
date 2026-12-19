import { useEffect, useState } from 'react'
import { ContextMenu, type MenuItem } from './ContextMenu.tsx'
import { reportError } from '../lib/toast.ts'

const editableOf = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.('input,textarea,[contenteditable="true"]') as HTMLInputElement | HTMLTextAreaElement | HTMLElement | null
const say = (name: string, detail?: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }))

/** The app's own menu wherever nothing more specific took the right-click: the browser's never shows. */
export function GlobalMenu() {
  const [at, setAt] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  useEffect(() => {
    const onMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return   // a menu of its own took it
      event.preventDefault()
      const items: MenuItem[] = []
      const picked = window.getSelection()?.toString().trim() ?? ''
      const field = editableOf(event.target)
      const link = (event.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      const copy = (text: string) => void navigator.clipboard.writeText(text).catch(reportError)
      if (field) {
        items.push({ label: 'Cut', run: () => { field.focus(); document.execCommand('cut') } })
        items.push({ label: 'Copy', run: () => { field.focus(); document.execCommand('copy') } })
        items.push({ label: 'Paste', run: () => void navigator.clipboard.readText().then((text) => { field.focus(); document.execCommand('insertText', false, text) }).catch(reportError) })
        items.push({ label: 'Select all', run: () => { field.focus(); document.execCommand('selectAll') } })
      } else if (picked) {
        items.push({ label: 'Copy', run: () => copy(picked) })
        items.push({ label: 'Ask about this', run: () => say('orchestrator:ask-window', { quote: picked, x: event.clientX, y: event.clientY + 16 }) })
      }
      if (link) {
        items.push({ label: 'Open link', run: () => window.open(link.href, '_blank', 'noopener') })
        items.push({ label: 'Copy link', run: () => copy(link.href) })
      }
      items.push({ label: 'Ask here', run: () => say('orchestrator:ask-window', { quote: '', x: event.clientX, y: event.clientY }) })
      items.push({ label: 'New session', run: () => say('orchestrator:create', 'session') })
      items.push({ label: 'New terminal', run: () => say('orchestrator:create', 'terminal') })
      items.push({ label: 'New artifact', run: () => say('orchestrator:create', 'artifact') })
      items.push({ label: 'Settings', run: () => say('orchestrator:open-settings') })
      setAt({ x: event.clientX, y: event.clientY, items })
    }
    window.addEventListener('contextmenu', onMenu)
    return () => window.removeEventListener('contextmenu', onMenu)
  }, [])
  return at ? <ContextMenu x={at.x} y={at.y} items={at.items} onClose={() => setAt(null)} /> : null
}
