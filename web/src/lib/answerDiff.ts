/** What an answer page changed: new blocks marked green, removed ones folded in red, visuals swapped whole. */

const BLOCKS = 'p,li,tr,h1,h2,h3,h4,h5,h6,pre,blockquote,dt,dd,summary,figcaption'
const VISUAL = 'svg,img,canvas,video,iframe'

/** The app's palette as variables, the default when no theme is given. */
export const DEFAULT_THEME = ':root{--ink-950:20 17 14;--ink-900:27 23 20;--ink-850:34 29 25;--ink-800:42 36 31;--ink-300:176 164 149;--ink-200:216 206 194;'
  + '--ink-100:240 234 225;--accent:217 140 74;--ok:63 185 80;--warn:210 153 34;--bad:248 81 73;--link:122 162 255;color-scheme:dark}'

/** The page's look, from the app's theme variables; the page's own styles come later and win. */
export const ANSWER_STYLE = `
html{background:rgb(var(--ink-950))}
body{font:14px/1.55 var(--ui-font,system-ui,-apple-system,sans-serif);margin:16px 18px;color:rgb(var(--ink-200));background:rgb(var(--ink-950))}
h1,h2,h3,h4,summary{color:rgb(var(--ink-100));line-height:1.3}h1{font-size:19px;margin:4px 0 12px}h2{font-size:16px}
a{color:rgb(var(--link))}::selection{background:rgb(var(--accent) / .35)}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;background:rgb(var(--ink-900));border-radius:5px}
code{padding:1px 5px}pre{padding:8px 10px;overflow:auto;border:1px solid rgb(var(--ink-800))}
details{border:1px solid rgb(var(--ink-800));border-radius:10px;padding:4px 12px;margin:10px 0;background:rgb(var(--ink-900))}
details>summary{cursor:pointer;font-weight:600;padding:5px 0}summary::marker{color:rgb(var(--accent))}
details[open]>*:not(summary){animation:sl-in .25s ease-out}
table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid rgb(var(--ink-800));padding:4px 10px;text-align:left}
th{background:rgb(var(--ink-850));color:rgb(var(--ink-100));font-weight:600}
svg{max-width:100%}
.sl-new{background:rgb(var(--ok) / .16);border-radius:3px;animation:sl-glow 1.2s ease-out}
.sl-gone{color:rgb(var(--bad));border-color:rgb(var(--bad) / .4);background:rgb(var(--bad) / .08)}.sl-gone>summary{font-weight:400;font-size:12px;color:rgb(var(--bad))}
.sl-gone div{text-decoration:line-through;white-space:pre-wrap}
@keyframes sl-in{from{opacity:0;transform:translateY(-4px)}}
@keyframes sl-glow{from{background:rgb(var(--ok) / .45)}}
`

const keyOf = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim()
/** The innermost blocks of a page, in order; a visual is not text and is never diffed. */
function blocksOf(root: Element): Element[] {
  return [...root.querySelectorAll(BLOCKS)].filter((element) => !element.querySelector(BLOCKS) && !element.closest(VISUAL) && keyOf(element))
}

/** Which of `before` stay, as pairs of indexes: the longest common run of equal blocks. */
function common(before: string[], after: string[]): Array<[number, number]> {
  const rows = before.length, cols = after.length
  const table = Array.from({ length: rows + 1 }, () => new Uint16Array(cols + 1))
  for (let i = rows - 1; i >= 0; i--) for (let j = cols - 1; j >= 0; j--) {
    table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  }
  const pairs: Array<[number, number]> = []
  for (let i = 0, j = 0; i < rows && j < cols;) {
    if (before[i] === after[j]) { pairs.push([i, j]); i++; j++ } else if (table[i + 1][j] >= table[i][j + 1]) i++; else j++
  }
  return pairs
}

/** A fold of what was removed, shaped to fit where it goes: a row in a table, an item in a list. */
function fold(doc: Document, anchor: Element, gone: string[]): Element {
  const details = doc.createElement('details')
  details.className = 'sl-gone'
  details.innerHTML = `<summary>${gone.length} ${gone.length === 1 ? 'line' : 'lines'} removed</summary>`
  const body = doc.createElement('div')
  body.textContent = gone.join('\n')
  details.append(body)
  if (anchor.tagName === 'TR') {
    const row = doc.createElement('tr'), cell = doc.createElement('td')
    cell.colSpan = 99
    cell.append(details)
    row.append(cell)
    return row
  }
  if (anchor.tagName === 'LI') { const item = doc.createElement('li'); item.append(details); return item }
  return details
}

/** The page to show: `after`, with what changed since `before` marked; the page as it is when there is nothing to compare. */
export function diffAnswer(before: string | null, after: string, script = '', theme = DEFAULT_THEME): string {
  const doc = new DOMParser().parseFromString(after, 'text/html')
  const style = doc.createElement('style')
  style.textContent = ANSWER_STYLE
  const palette = doc.createElement('style')
  palette.id = 'sl-theme'
  palette.textContent = theme
  doc.head.prepend(palette, style)
  if (before !== null && before !== after) {
    const was = blocksOf(new DOMParser().parseFromString(before, 'text/html').body)
    const now = blocksOf(doc.body)
    const pairs = common(was.map(keyOf), now.map(keyOf))
    const kept = new Set(pairs.map(([, j]) => j))
    now.forEach((element, j) => { if (!kept.has(j)) element.classList.add('sl-new') })
    // Each run of removed blocks folds in beside a kept neighbour of its own kind: after the one before it, else before the one after it.
    let from = 0, previous: Element | undefined
    for (const [i, j] of [...pairs, [was.length, now.length] as [number, number]]) {
      const run = was.slice(from, i)
      from = i + 1
      const next = now[j] as Element | undefined
      // Blocks that shared a container fold together: the last items of a list apart from the first rows of a table.
      const groups: Element[][] = []
      for (const block of run) { if (groups.at(-1)?.[0].parentElement === block.parentElement) groups.at(-1)!.push(block); else groups.push([block]) }
      let after = previous
      for (const group of groups) {
        const kind = group[0].tagName, gone = group.map(keyOf)
        if (after && (after.tagName === kind || next?.tagName !== kind)) { const folded = fold(doc, after, gone); after.after(folded); after = folded }
        else if (next) next.before(fold(doc, next, gone))
        else doc.body.append(fold(doc, doc.body, gone))
      }
      previous = next
    }
  }
  if (script) { const tag = doc.createElement('script'); tag.textContent = script; doc.body.append(tag) }
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`
}
