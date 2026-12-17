// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { applyAppearance, channelsOf, contrast, currentLook, DEFAULT_APPEARANCE, editorTheme, FONTS, hexOf, lookOf, onLook, terminalTheme, THEMES, type ThemeName } from '../src/lib/theme.ts'

const varsOf = (root: HTMLElement) => ({
  bg: root.style.getPropertyValue('--ink-950'),
  border: root.style.getPropertyValue('--ink-800'),
  accent: root.style.getPropertyValue('--accent'),
  font: root.style.getPropertyValue('--ui-font'),
  size: root.style.getPropertyValue('--ui-font-size'),
})

describe('channelsOf', () => {
  it('reads a hex colour with or without the hash, and refuses anything half-typed', () => {
    expect(channelsOf('#d98c4a')).toBe('217 140 74')
    expect(channelsOf('D98C4A')).toBe('217 140 74')
    expect(channelsOf('#000000')).toBe('0 0 0')
    for (const bad of ['', '#fff', '#12345', 'rgb(1,2,3)', '#gggggg', '#1234567']) {
      expect(channelsOf(bad)).toBeNull()
    }
  })
})

describe('applyAppearance', () => {
  it('paints the chosen theme onto the document', () => {
    const root = document.createElement('div')
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'cold' }, root)
    expect(varsOf(root).bg).toBe(THEMES.cold.ink['950'])
    expect(varsOf(root).accent).toBe(THEMES.cold.accent)
    expect(varsOf(root).font).toBe(FONTS.system.stack)
  })

  it('lets custom colours win over the theme, and ignores an unparseable one', () => {
    const root = document.createElement('div')
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'warm', accent: '#ffffff', border: '#010203', background: '#ff0000' }, root)
    expect(varsOf(root).accent).toBe('255 255 255')
    expect(varsOf(root).border).toBe('1 2 3')
    expect(varsOf(root).bg).toBe('255 0 0')
    // A colour still being typed leaves the theme's own value in place rather than blanking it.
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'warm', border: '#12' }, root)
    expect(varsOf(root).border).toBe(THEMES.warm.ink['800'])
    expect(varsOf(root).accent).toBe(THEMES.warm.accent)
  })

  it('keeps the text size sane and falls back when the theme or font is unknown', () => {
    const root = document.createElement('div')
    applyAppearance({ ...DEFAULT_APPEARANCE, fontSize: 400 }, root)
    expect(varsOf(root).size).toBe('20px')
    applyAppearance({ ...DEFAULT_APPEARANCE, fontSize: 1 }, root)
    expect(varsOf(root).size).toBe('10px')
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'nope' as any, font: 'nope' as any }, root)
    expect(varsOf(root).bg).toBe(THEMES.warm.ink['950'])
    expect(varsOf(root).font).toBe(FONTS.system.stack)
  })
})

const names = Object.keys(THEMES) as ThemeName[]
const look = (theme: ThemeName, over = {}) => lookOf({ ...DEFAULT_APPEARANCE, theme, ...over })

describe('every theme can be read', () => {
  it.each(names)('%s: words on the page, on panels and on buttons, and the colours that mean something', (name) => {
    const { ink, accent, vars } = look(name)
    const strong = name === 'contrast'
    for (const back of [ink[950], ink[900], ink[850]]) {
      for (const [shade, least] of [[100, 10], [200, 8], [300, 5], [400, 3.5], [500, strong ? 7 : 2]] as const) expect(contrast(ink[shade], back), `${shade} on ${back}`).toBeGreaterThanOrEqual(least)
      for (const word of ['ok', 'warn', 'bad', 'ok-ink', 'warn-ink', 'bad-ink', 'claude', 'codex', 'merged', 'link']) expect(contrast(vars[`--${word}`], back), `${word} on ${back}`).toBeGreaterThanOrEqual(4)
      expect(contrast(accent, back)).toBeGreaterThanOrEqual(4)
    }
    expect(contrast(ink[200], ink[800])).toBeGreaterThanOrEqual(7)   // a button
    expect(contrast(vars['--on-accent'], accent)).toBeGreaterThanOrEqual(strong ? 7 : 2.6)
    expect(contrast(vars['--bad-ink'], vars['--error-page'])).toBeGreaterThanOrEqual(4.5)
  })
  it('there are dark and light ones, each with a name', () => {
    expect(names).toHaveLength(8)
    expect(names.filter((name) => look(name).light)).toEqual(['paper', 'daylight'])
    expect(new Set(names.map((name) => THEMES[name].label)).size).toBe(8)
  })
})

describe('a page colour of your own', () => {
  it('takes the panels along, and words that can be read on it', () => {
    const light = look('warm', { background: '#f4f4f4' })
    expect(light.light).toBe(true)
    const dark = look('paper', { background: '#101820' })
    expect(dark.light).toBe(false)
    for (const { ink } of [light, dark]) expect(contrast(ink[100], ink[900])).toBeGreaterThan(10)
    // Same kind of page: the theme's own words, its panels moved as far as the page was.
    const shifted = look('warm', { background: '#1e1b18' })
    expect(shifted.ink[100]).toBe(THEMES.warm.ink[100])
    expect(shifted.ink[900]).toBe('37 33 30')
    expect(look('warm', { background: '#000000' }).ink[900]).toBe('7 6 6')
    expect(look('warm', { accent: '#ffe08a' }).vars['--on-accent']).toBe('20 17 14')   // dark words on a bright button
  })
})

describe('what paints itself', () => {
  it('is told once for each change, and the first paint of the next visit knows the page', () => {
    const root = document.createElement('div')
    applyAppearance({ ...DEFAULT_APPEARANCE }, root)
    let told = 0
    const leave = onLook(() => { told++ })
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'paper' }, root)
    applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'paper', fontSize: 15 }, root)   // no colour changed
    expect([told, currentLook().light, root.dataset.light, root.style.getPropertyValue('color-scheme')]).toEqual([1, true, 'true', 'light'])
    expect(JSON.parse(localStorage.getItem('orchestrator.page')!)).toContain('--ink-950: 246 241 232')
    leave()
    applyAppearance({ ...DEFAULT_APPEARANCE }, root)
    expect([told, root.dataset.light]).toEqual([1, 'false'])
  })
  it('the editor and the terminal take the page, the words and the accent', () => {
    const [dark, light] = [look('warm'), look('daylight')]
    expect(editorTheme(dark)).toMatchObject({ base: 'vs-dark', inherit: true, colors: { 'editor.background': '#14110e', 'editorCursor.foreground': '#d98c4a' } })
    expect(editorTheme(light).base).toBe('vs')
    expect(terminalTheme(dark)).toEqual({ background: '#14110e', foreground: '#f0eae1', cursor: '#d98c4a', selectionBackground: '#d98c4a55' })
    const colours = terminalTheme(light) as Record<string, string>
    for (const name of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightGreen', 'brightWhite']) expect(contrast(channelsOf(colours[name])!, channelsOf(colours.background)!), name).toBeGreaterThanOrEqual(4.5)
    expect(hexOf('1 2 3')).toBe('#010203')
  })
})
