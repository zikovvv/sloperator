// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ANSWER_STYLE, DEFAULT_THEME, diffAnswer } from '../src/lib/answerDiff.ts'

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const marked = (html: string) => [...parse(html).querySelectorAll('.sl-new')].map((element) => element.textContent)
const folds = (html: string) => [...parse(html).querySelectorAll('.sl-gone')].map((element) => [element.parentElement!.tagName, element.querySelector('summary')!.textContent, element.querySelector('div')!.textContent])

describe('what an answer page changed', () => {
  it('styles the page and marks nothing when there is nothing to compare, or nothing changed', () => {
    const page = '<p>One</p>'
    const plain = diffAnswer(null, page)
    expect(plain.startsWith('<!DOCTYPE html><html>')).toBe(true)
    expect([...parse(plain).querySelectorAll('style')].slice(0, 2).map((style) => [style.id, style.textContent])).toEqual([['sl-theme', DEFAULT_THEME], ['', ANSWER_STYLE]])
    // The app's theme first, so the page's own styles still win over it.
    expect(parse(diffAnswer(null, '<style>b{}</style><p>x</p>', '', ':root{--ink-950:1 2 3}')).querySelector('#sl-theme')!.textContent).toBe(':root{--ink-950:1 2 3}')
    expect(marked(plain)).toEqual([])
    expect(marked(diffAnswer(page, page))).toEqual([])
    expect(parse(diffAnswer(null, page, 'parent.x = 1')).body.lastElementChild!.outerHTML).toBe('<script>parent.x = 1</script>')
  })

  it('marks new blocks green and folds removed ones in red where they were, shaped as rows and items in tables and lists', () => {
    const before = '<h2>Cause</h2><p>The reload.</p><p>Blur.</p><ul><li>a</li><li>b</li></ul><table><tr><td>x</td></tr><tr><td>y</td></tr></table><p>end</p>'
    const after = '<h2>Cause</h2><p>The reload.</p><p>41 ms each.</p><ul><li>a</li></ul><table><tr><td>y</td></tr></table><p>end</p>'
    const html = diffAnswer(before, after)
    expect(marked(html)).toEqual(['41 ms each.'])
    expect(folds(html)).toEqual([['BODY', '1 line removed', 'Blur.'], ['LI', '1 line removed', 'b'], ['TD', '1 line removed', 'x']])
    // Removed at the very end: folded in after the last block; several at once are counted.
    expect(folds(diffAnswer('<p>keep</p><p>gone</p><p>too</p>', '<p>keep</p>'))).toEqual([['BODY', '2 lines removed', 'gone\ntoo']])
    // Everything removed: folded into the empty page. Removed first, before a block of its kind; else after the one before it.
    expect(folds(diffAnswer('<p>gone</p>', '<div></div>'))).toEqual([['BODY', '1 line removed', 'gone']])
    expect(parse(diffAnswer('<p>gone</p><p>kept</p>', '<p>kept</p>')).body.firstElementChild!.className).toBe('sl-gone')
    expect(folds(diffAnswer('<p>a</p><li>gone</li><h2>b</h2>', '<p>a</p><h2>b</h2>'))).toEqual([['BODY', '1 line removed', 'gone']])
  })

  it('diffs only the innermost blocks, and swaps visuals whole', () => {
    const before = '<details open><summary>Numbers</summary><p>9 screens</p></details><svg><foreignObject><p>old label</p></foreignObject></svg>'
    const after = '<details open><summary>Numbers</summary><p>9 screens</p><p>41 ms</p></details><svg><foreignObject><p>new label</p></foreignObject></svg>'
    expect(marked(diffAnswer(before, after))).toEqual(['41 ms'])
    expect(folds(diffAnswer(before, after))).toEqual([])
  })
})
