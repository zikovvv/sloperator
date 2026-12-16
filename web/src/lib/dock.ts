import { useEffect, useState } from 'react'
import { dockOf, type DockSettings } from '../../shared/spaces.ts'
import { api } from './api.ts'
import { quiet } from './quiet.ts'

/** How the dock is set up, now and as Settings changes it. */
export function useDock(): DockSettings {
  const [dock, setDock] = useState<DockSettings>(() => dockOf(null))
  useEffect(() => {
    let live = true
    void api.settings().then((settings) => { if (live) setDock(dockOf(settings.dock)) }).catch(quiet)
    const onSettings = (event: Event) => setDock(dockOf((event as CustomEvent<{ dock?: unknown }>).detail.dock))
    window.addEventListener('orchestrator:settings', onSettings)
    return () => { live = false; window.removeEventListener('orchestrator:settings', onSettings) }
  }, [])
  return dock
}
