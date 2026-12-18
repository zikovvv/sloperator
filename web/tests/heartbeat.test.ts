import WebSocket from 'ws'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { startHarness, type Harness } from './helpers/server.ts'

describe('the socket heartbeat', () => {
  let h: Harness
  beforeAll(async () => { h = await startHarness(40) })
  afterAll(async () => { await h.stop() })
  const connect = (options: WebSocket.ClientOptions = {}) => {
    const socket = new WebSocket(`ws://127.0.0.1:${h.port}/ws`, { headers: { Origin: h.base }, ...options })
    const beats: number[] = []
    socket.on('message', (data) => { const event = JSON.parse(String(data)); if (event.type === 'beat') beats.push(event.every) })
    return { socket, beats, closed: new Promise<void>((resolve) => socket.on('close', () => resolve())) }
  }

  it('beats to every page, and drops a page that answers no ping', async () => {
    const live = connect(), deaf = connect({ autoPong: false })
    await vi.waitFor(() => expect(live.beats.length).toBeGreaterThanOrEqual(3), { timeout: 2000 })
    expect(live.beats.every((every) => every === 40)).toBe(true)
    await deaf.closed   // never answered a ping: terminated
    expect(live.socket.readyState).toBe(WebSocket.OPEN)
    live.socket.close()
  })
})
