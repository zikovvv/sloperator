import type { Notice } from '../../shared/notices.ts'

let asked = false
/** The screen of Spaces in view, when one is: what happens there is seen on its window, with no toast over it. */
let inView: string | null = null
export const setInView = (screenID: string | null) => { inView = screenID }

/**
 * A toast in the page; with the page in the background also the system's own notification. In the
 * packaged app the Electron shell raises that one, with sound. Permission is asked for once.
 */
export function showNotice(notice: Notice) {
  const focused = document.hasFocus()
  if (focused && inView && notice.where?.screenID === inView) return
  window.dispatchEvent(new CustomEvent<Notice>('orchestrator:notice', { detail: notice }))
  if (focused || isElectron() || !('Notification' in window)) return

  const raise = () => {
    if (Notification.permission !== 'granted') return
    const shown = new Notification(notice.title, { body: notice.body, tag: notice.id })
    shown.onclick = () => {
      window.focus()
      window.dispatchEvent(new CustomEvent<Notice>('orchestrator:open', { detail: notice }))
    }
  }

  if (Notification.permission === 'granted') return raise()
  if (Notification.permission === 'denied' || asked) return
  asked = true
  void Notification.requestPermission().then(raise)
}

function isElectron(): boolean {
  return navigator.userAgent.includes('Electron')
}
