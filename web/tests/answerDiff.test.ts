// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ANSWER_STYLE, DEFAULT_THEME, diffAnswer } from '../src/lib/answerDiff.ts'

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const marked = (html: string) => [...parse(html).querySelectorAll('.sl-new')].map((element) => element.textContent)
const folds = (html: string) => [...parse(html).querySelectorAll('.sl-gone')].map((element) => [element.querySelector('summary')!.textContent,
  ...[...element.querySelectorAll('div')].map((row) => [row.querySelector('small')?.textContent ?? '', row.querySelector('del')!.textContent])])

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

  it('marks new blocks green and lists every removed one in a single fold on top, each with the heading it was under', () => {
    const before = '<p>Intro gone.</p><h2>Cause</h2><p>The reload.</p><p>Blur.</p><ul><li>a</li><li>b</li></ul><table><tr><td>x</td></tr><tr><td>y</td></tr></table><p>end</p>'
    const after = '<h2>Cause</h2><p>The reload.</p><p>41 ms each.</p><ul><li>a</li></ul><table><tr><td>y</td></tr></table><p>end</p>'
    const html = diffAnswer(before, after)
    expect(marked(html)).toEqual(['41 ms each.'])
    expect(folds(html)).toEqual([['4 lines removed', ['', 'Intro gone.'], ['near: Cause', 'Blur.'], ['near: Cause', 'b'], ['near: Cause', 'x']]])
    expect(parse(html).body.firstElementChild!.className).toBe('sl-gone')   // on top, folded
    expect(parse(html).body.firstElementChild!.hasAttribute('open')).toBe(false)
    expect(folds(diffAnswer('<p>keep</p><p>gone</p>', '<p>keep</p>'))).toEqual([['1 line removed', ['', 'gone']]])
  })

  it('takes the same words rewrapped, retagged or regrouped as unchanged: one changed sentence is one add and one removal', () => {
    const before = '<h1>Lag</h1><p>The switcher reloads state. It blurs the backdrop. Each frame takes 41 ms.</p><ul><li>Screens: 9</li><li>Windows: 30</li></ul>'
    // The whole page rewritten: chapters around it, the paragraph split, the list as a table, one sentence changed.
    const after = '<h1>Lag</h1><details open><summary>Cause</summary><p>The switcher reloads state.</p><p>It blurs the backdrop. Each frame takes 12 ms.</p></details>'
      + '<table><tr><td>Screens: 9</td></tr><tr><td>Windows: 30</td></tr></table>'
    const html = diffAnswer(before, after)
    expect(marked(html)).toEqual(['Cause', 'It blurs the backdrop. Each frame takes 12 ms.'])
    expect(folds(html)).toEqual([['1 line removed', ['near: Lag', 'The switcher reloads state. It blurs the backdrop. Each frame takes 41 ms.']]])
    // An answer added as a chapter, the earlier one closed: the earlier one carries no mark at all.
    const first = '<details open><summary>Why it lags</summary><p>The reload.</p></details>'
    const second = '<details><summary>Why it lags</summary><p>The reload.</p></details><details open><summary>Who owns it</summary><p>The UI team.</p></details>'
    expect(marked(diffAnswer(first, second))).toEqual(['Who owns it', 'The UI team.'])
    expect(folds(diffAnswer(first, second))).toEqual([])
  })

  it('diffs only the innermost blocks, and swaps visuals whole', () => {
    const before = '<details open><summary>Numbers</summary><p>9 screens</p></details><svg><foreignObject><p>old label</p></foreignObject></svg>'
    const after = '<details open><summary>Numbers</summary><p>9 screens</p><p>41 ms</p></details><svg><foreignObject><p>new label</p></foreignObject></svg>'
    expect(marked(diffAnswer(before, after))).toEqual(['41 ms'])
    expect(folds(diffAnswer(before, after))).toEqual([])
  })
})
