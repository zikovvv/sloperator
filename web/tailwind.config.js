export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // One palette, used everywhere — the native app's ad-hoc greys are why it looked cheap.
        // Channels, not hex: the palette is swapped at runtime from settings, and Tailwind needs
        // rgb(var(--x) / <alpha-value>) for the /80-style opacities used throughout.
        ink: Object.fromEntries([950, 900, 850, 800, 700, 600, 500, 400, 300, 200, 100]
          .map((shade) => [shade, `rgb(var(--ink-${shade}) / <alpha-value>)`])),
        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          soft: 'rgb(var(--accent) / 0.13)',
          strong: 'rgb(var(--accent) / 0.85)',
        },
        'on-accent': 'rgb(var(--on-accent) / <alpha-value>)',
        // What stands out from the page: white over a dark one, black over a light one.
        lift: 'rgb(var(--lift) / <alpha-value>)',
        ...Object.fromEntries(['ok', 'warn', 'bad', 'ok-ink', 'warn-ink', 'bad-ink', 'error-page', 'claude', 'codex', 'merged', 'link', 'rose', 'gold', 'leaf', 'plum', 'sky']
          .map((name) => [name, `rgb(var(--${name}) / <alpha-value>)`])),
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'SF Mono', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
}
