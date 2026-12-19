/** What an answer page changed: new blocks marked green, removed ones in one red fold on top, visuals swapped whole. */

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
.tldr,.callout{border-left:3px solid rgb(var(--accent));background:rgb(var(--accent) / .12);border-radius:6px;padding:6px 10px;margin:4px 0 10px;color:rgb(var(--ink-100))}
.tldr{font-weight:500}.tldr::before{content:'TL;DR';font-weight:700;font-size:11px;letter-spacing:.04em;color:rgb(var(--accent));margin-right:8px}
.callout.warn{border-color:rgb(var(--warn));background:rgb(var(--warn) / .1)}.callout.bad{border-color:rgb(var(--bad));background:rgb(var(--bad) / .1)}
.sl-new{background:rgb(var(--ok) / .16);border-radius:3px;animation:sl-glow 1.2s ease-out}
.sl-new[class]{background-image:linear-gradient(rgb(var(--ok) / .16),rgb(var(--ok) / .16))!important;box-shadow:inset 3px 0 rgb(var(--ok) / .7)!important}
.sl-gone{border-color:rgb(var(--bad) / .35);background:rgb(var(--bad) / .06);padding:0 10px;margin:0 0 10px}
.sl-gone>summary{font-weight:400;font-size:12px;color:rgb(var(--bad));padding:3px 0}
.sl-gone>div{color:rgb(var(--ink-300));font-size:12.5px;margin:4px 0 6px}.sl-gone small{display:block;font-size:11px;opacity:.75}
.sl-gone del{text-decoration-color:rgb(var(--bad) / .7);white-space:pre-wrap}
@keyframes sl-in{from{opacity:0;transform:translateY(-4px)}}
@keyframes sl-glow{from{background:rgb(var(--ok) / .45)}}
html{scrollbar-width:none}html::-webkit-scrollbar{display:none}html.sl-mapped body{margin-right:52px}
#sl-map{position:fixed;top:0;right:0;bottom:0;width:36px;background:rgb(var(--ink-900) / .9);border-left:1px solid rgb(var(--ink-800));cursor:pointer;z-index:2147483646;touch-action:none}
#sl-map>i{position:absolute;left:4px;background:rgb(var(--ink-300) / .3);border-radius:1px}#sl-map>i.sl-h{background:rgb(var(--ink-100) / .6)}
#sl-map>i.sl-fold{background:rgb(var(--accent) / .55);height:2px!important}
#sl-map>b{position:absolute;right:0;width:9px;height:3px;margin-top:-1px;cursor:pointer}.sl-tick-new{background:rgb(var(--ok))}.sl-tick-gone{background:rgb(var(--bad))}
#sl-map>.sl-view{position:absolute;left:0;right:0;background:rgb(var(--ink-100) / .07);border:1px solid rgb(var(--ink-300) / .35);border-radius:2px;pointer-events:none}
#sl-next{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);font:12px var(--ui-font,system-ui);padding:3px 10px;border-radius:99px;border:1px solid rgb(var(--ok) / .5);
background:rgb(var(--ink-900));color:rgb(var(--ink-100));cursor:pointer;z-index:2147483646;box-shadow:0 2px 8px rgb(0 0 0 / .3)}#sl-next[data-up]{top:10px;bottom:auto}#sl-next[hidden],#sl-map[hidden]{display:none}
`

const HEADINGS = 'h1,h2,h3,h4,h5,h6,summary'
const said = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim()
const keyOf = (element: Element) => said(element).toLowerCase()
/** The innermost blocks of a page, in order; a visual is not text and is never diffed. */
function blocksOf(root: Element): Element[] {
  return [...root.querySelectorAll(BLOCKS)].filter((element) => !element.closest(VISUAL) && !element.querySelector(BLOCKS) && keyOf(element))
}
/** All of a page's words in one line: a block whose words are in it was there, however it was wrapped or tagged. */
const wordsOf = (blocks: Element[]) => ` ${blocks.map(keyOf).join(' ')} `

/** Everything removed in one fold on top: each piece struck through, with the heading it was under. */
function removed(doc: Document, gone: Array<{ text: string; near: string }>): Element {
  const details = doc.createElement('details')
  details.className = 'sl-gone'
  details.innerHTML = `<summary>${gone.length} ${gone.length === 1 ? 'line' : 'lines'} removed</summary>`
  for (const piece of gone) {
    const row = doc.createElement('div'), text = doc.createElement('del')
    if (piece.near) { const near = doc.createElement('small'); near.textContent = `near: ${piece.near}`; row.append(near) }
    text.textContent = piece.text
    row.append(text)
    details.append(row)
  }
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
    const then = wordsOf(was), still = wordsOf(now)
    for (const block of now) if (!then.includes(` ${keyOf(block)} `)) block.classList.add('sl-new')
    const gone: Array<{ text: string; near: string }> = []
    let near = ''
    for (const block of was) {
      if (!still.includes(` ${keyOf(block)} `)) gone.push({ text: said(block), near })
      if (block.matches(HEADINGS)) near = said(block)
    }
    if (gone.length) doc.body.prepend(removed(doc, gone))
  }
  if (script) { const tag = doc.createElement('script'); tag.textContent = script; doc.body.append(tag) }
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`
}
