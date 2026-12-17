import { useSyncExternalStore } from 'react'
import { writeStored } from './resizable.ts'

/**
 * The palette lives in CSS variables so it can change without a rebuild. Every value is
 * space-separated RGB channels, because Tailwind needs `rgb(var(--x) / <alpha-value>)` for the
 * `/80`-style opacities used all over the styles.
 */
export type ThemeName = 'warm' | 'cold' | 'neutral' | 'forest' | 'plum' | 'contrast' | 'paper' | 'daylight'
export type FontName = 'system' | 'mono' | 'serif'

export interface Appearance {
  theme: ThemeName
  /** Overrides on top of the theme; empty means "whatever the theme says". */
  accent: string
  border: string
  background: string
  font: FontName
  fontSize: number
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'warm', accent: '', border: '', background: '', font: 'system', fontSize: 13,
}

type Shades = Record<string, string>
interface Theme { label: string; light?: boolean; ink: Shades; accent: string }

const shades = (...values: string[]): Shades =>
  Object.fromEntries([950, 900, 850, 800, 700, 600, 500, 400, 300, 200, 100].map((shade, index) => [shade, values[index]]))

/** 950 is the page, 100 is the strongest text; the steps between are backgrounds, borders and quieter text. */
export const THEMES: Record<ThemeName, Theme> = {
  warm: {
    label: 'Warm dark', accent: '217 140 74',
    ink: shades('20 17 14', '27 23 20', '34 29 25', '42 36 31', '54 46 40', '69 59 51', '93 81 71', '133 120 104', '176 164 149', '216 206 194', '240 234 225'),
  },
  neutral: {
    label: 'Graphite', accent: '155 140 255',
    ink: shades('14 14 15', '21 21 23', '26 26 29', '33 33 36', '43 43 47', '58 58 63', '82 82 90', '116 116 126', '161 161 170', '202 202 210', '237 237 240'),
  },
  cold: {
    label: 'Midnight blue', accent: '91 140 255',
    ink: shades('11 13 18', '17 20 27', '22 26 35', '28 32 41', '37 42 53', '51 57 71', '74 81 99', '107 114 134', '154 161 179', '196 201 214', '230 233 240'),
  },
  forest: {
    label: 'Forest', accent: '24 150 98',
    ink: shades('10 18 15', '15 26 22', '20 33 28', '28 45 38', '39 60 51', '54 81 69', '84 115 101', '118 149 135', '162 188 176', '201 220 211', '232 243 238'),
  },
  plum: {
    label: 'Plum and pink', accent: '232 62 140',
    ink: shades('18 12 24', '26 18 34', '33 24 43', '45 33 58', '60 45 77', '80 62 101', '112 92 136', '148 128 171', '187 170 206', '219 207 232', '243 236 250'),
  },
  contrast: {
    label: 'High contrast', accent: '255 209 64',
    ink: shades('0 0 0', '8 8 8', '16 16 16', '64 64 64', '84 84 84', '128 128 128', '172 172 172', '200 200 200', '224 224 224', '242 242 242', '255 255 255'),
  },
  paper: {
    label: 'Light paper', light: true, accent: '178 90 28',
    ink: shades('246 241 232', '252 249 243', '255 253 249', '229 221 208', '216 206 190', '156 142 122', '128 114 96', '106 94 79', '82 72 60', '57 50 42', '33 28 23'),
  },
  daylight: {
    label: 'Daylight', light: true, accent: '31 99 214',
    ink: shades('240 243 247', '250 251 253', '255 255 255', '220 226 234', '204 212 223', '142 153 170', '110 121 138', '90 100 116', '67 76 91', '43 50 62', '20 25 33'),
  },
}

/** Colours that mean something, in the two strengths a dark and a light page need. `-ink` is for words. */
const MEANINGS = {
  dark: {
    ok: '63 185 80', warn: '210 153 34', bad: '248 81 73', 'ok-ink': '63 185 80', 'warn-ink': '254 240 138', 'bad-ink': '254 202 202',
    rose: '224 108 117', gold: '229 192 123', leaf: '111 191 115', plum: '198 120 221', sky: '91 154 216', link: '122 162 255',
    claude: '251 146 60', codex: '45 212 191', merged: '192 132 252', 'error-page': '42 20 22',
  },
  light: {
    ok: '26 127 55', warn: '154 103 0', bad: '207 34 46', 'ok-ink': '26 127 55', 'warn-ink': '122 80 0', 'bad-ink': '164 14 38',
    rose: '190 50 62', gold: '150 104 16', leaf: '40 124 48', plum: '142 60 168', sky: '28 98 168', link: '24 84 200',
    claude: '186 84 10', codex: '12 122 108', merged: '126 60 200', 'error-page': '255 236 236',
  },
}

export const FONTS: Record<FontName, { label: string; stack: string }> = {
  system: { label: 'System', stack: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif" },
  mono: { label: 'Monospace', stack: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, monospace" },
  serif: { label: 'Serif', stack: "'New York', 'Iowan Old Style', Georgia, serif" },
}

/** "#d98c4a" -> "217 140 74"; anything unparseable is ignored so a half-typed value cannot blank the UI. */
export function channelsOf(hex: string): string | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const value = parseInt(match[1], 16)
  return `${(value >> 16) & 255} ${(value >> 8) & 255} ${value & 255}`
}

const numbers = (channels: string) => channels.split(' ').map(Number)
export const hexOf = (channels: string, alpha = '') => `#${numbers(channels).map((part) => part.toString(16).padStart(2, '0')).join('')}${alpha}`

/** How bright a colour is to the eye, 0 to 1 (WCAG). */
function luminance(channels: string): number {
  const [r, g, b] = numbers(channels).map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

/** Everything the page, the editor, the terminal and the diagrams paint with. */
export interface Look { light: boolean; ink: Shades; accent: string; vars: Record<string, string> }

export function lookOf({ theme: name, accent, border, background }: Pick<Appearance, 'theme' | 'accent' | 'border' | 'background'>): Look {
  const theme = THEMES[name] ?? THEMES.warm
  let ink = { ...theme.ink }
  let light = !!theme.light
  const page = channelsOf(background)
  if (page) {
    // Words stay readable on it: a light page under a dark theme takes the light theme's words, and the other way round.
    light = luminance(page) > 0.18   // where dark words start to read better than light ones
    if (light !== !!theme.light) ink = { ...THEMES[light ? 'daylight' : 'neutral'].ink }
    const from = numbers(ink[950]), to = numbers(page)
    for (const shade of [900, 850, 800, 700, 600]) ink[shade] = numbers(ink[shade]).map((part, index) => Math.max(0, Math.min(255, part + to[index] - from[index]))).join(' ')
    ink[950] = page
  }
  ink[800] = channelsOf(border) ?? ink[800]   // borders are ink-800 everywhere
  const main = channelsOf(accent) ?? theme.accent
  const vars: Record<string, string> = { accent: main, 'on-accent': luminance(main) > 0.45 ? '20 17 14' : '255 255 255', lift: light ? '0 0 0' : '255 255 255', ...MEANINGS[light ? 'light' : 'dark'] }
  for (const [shade, channels] of Object.entries(ink)) vars[`ink-${shade}`] = channels
  return { light, ink, accent: main, vars: Object.fromEntries(Object.entries(vars).map(([key, value]) => [`--${key}`, value])) }
}

let shown = lookOf(DEFAULT_APPEARANCE)
const listeners = new Set<() => void>()
export const currentLook = () => shown
export function onLook(run: () => void) {
  listeners.add(run)
  return () => { listeners.delete(run) }
}
export const useLook = () => useSyncExternalStore(onLook, currentLook)

const PAGE_KEY = 'orchestrator.page'   // read by index.html before anything else loads, so a light page does not start dark

/** Writes the palette onto the document, and tells what paints itself (editors, terminals, diagrams). */
export function applyAppearance(appearance: Appearance, root: HTMLElement) {
  const look = lookOf(appearance)
  for (const [name, value] of Object.entries(look.vars)) root.style.setProperty(name, value)
  root.style.setProperty('color-scheme', look.light ? 'light' : 'dark')
  root.style.background = `rgb(${look.ink[950]})`
  root.dataset.light = String(look.light)
  root.style.setProperty('--ui-font', (FONTS[appearance.font] ?? FONTS.system).stack)
  root.style.setProperty('--ui-font-size', `${Math.min(20, Math.max(10, appearance.fontSize))}px`)
  writeStored(PAGE_KEY, root.style.cssText)
  if (JSON.stringify(look) === JSON.stringify(shown)) return
  shown = look
  for (const run of [...listeners]) run()
}

/** The code editor's colours: its own for the code, the page's for everything around it. */
export function editorTheme({ light, ink, accent, vars }: Look) {
  return {
    base: light ? 'vs' as const : 'vs-dark' as const, inherit: true, rules: [],
    colors: {
      'editor.background': hexOf(ink[950]), 'editorGutter.background': hexOf(ink[950]), 'editor.foreground': hexOf(ink[100]),
      'editorLineNumber.foreground': hexOf(ink[500]), 'editorLineNumber.activeForeground': hexOf(ink[200]),
      'editor.selectionBackground': hexOf(accent, '55'), 'editor.inactiveSelectionBackground': hexOf(accent, '2e'), 'editorCursor.foreground': hexOf(accent),
      'editor.lineHighlightBorder': hexOf(ink[800]), 'editorWidget.background': hexOf(ink[900]), 'editorWidget.border': hexOf(ink[700]),
      'editorHoverWidget.background': hexOf(ink[900]), 'editorHoverWidget.border': hexOf(ink[700]),
      'menu.background': hexOf(ink[900]), 'menu.foreground': hexOf(ink[100]), 'menu.selectionBackground': hexOf(accent), 'menu.selectionForeground': hexOf(vars['--on-accent']),
      'peekViewEditor.background': hexOf(ink[900]), 'peekViewResult.background': hexOf(ink[900]), 'peekViewTitle.background': hexOf(ink[850]), 'peekView.border': hexOf(accent),
      'scrollbarSlider.background': hexOf(ink[600], '66'), 'scrollbarSlider.hoverBackground': hexOf(ink[500], '99'), 'scrollbarSlider.activeBackground': hexOf(ink[500]),
      'diffEditor.unchangedRegionBackground': hexOf(ink[900]), 'focusBorder': hexOf(accent),
    },
  }
}

/** The terminal's sixteen colours are made for a dark page; a light one needs darker ones. */
const ON_LIGHT = {
  black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0969da', magenta: '#8250df', cyan: '#167079', white: '#57606a',
  brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#0550ae', brightMagenta: '#6639ba', brightCyan: '#0d5f66', brightWhite: '#24292f',
}
export const terminalTheme = ({ light, ink, accent }: Look) =>
  ({ background: hexOf(ink[950]), foreground: hexOf(ink[100]), cursor: hexOf(accent), selectionBackground: hexOf(accent, '55'), ...(light ? ON_LIGHT : {}) })
