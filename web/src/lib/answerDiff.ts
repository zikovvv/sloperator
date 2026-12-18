/** What an answer page changed: new blocks marked green, removed ones folded in red, visuals swapped whole. */

const BLOCKS = 'p,li,tr,h1,h2,h3,h4,h5,h6,pre,blockquote,dt,dd,summary,figcaption'
const VISUAL = 'svg,img,canvas,video,iframe'

export const ANSWER_STYLE = `
body{font:14px/1.5 system-ui,-apple-system,sans-serif;margin:16px;color:#1d2321;background:#fff}
details{border:1px solid #e3e7e5;border-radius:8px;padding:4px 10px;margin:8px 0}
details>summary{cursor:pointer;font-weight:600;padding:4px 0}
details[open]>*:not(summary){animation:sl-in .25s ease-out}
table{border-collapse:collapse;margin:6px 0}td,th{border:1px solid #e3e7e5;padding:3px 8px;text-align:left}
.sl-new{background:#dcf5d3;border-radius:3px;animation:sl-glow 1.2s ease-out}
.sl-gone{color:#b3261e;border-color:#f1c6c2;background:#fff6f5}.sl-gone>summary{font-weight:400;font-size:12px}
.sl-gone div{text-decoration:line-through;white-space:pre-wrap}
@keyframes sl-in{from{opacity:0;transform:translateY(-4px)}}
@keyframes sl-glow{from{background:#a8e69a}}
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
export function diffAnswer(before: string | null, after: string): string {
  const doc = new DOMParser().parseFromString(after, 'text/html')
  const style = doc.createElement('style')
  style.textContent = ANSWER_STYLE
  doc.head.prepend(style)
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
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`
}
