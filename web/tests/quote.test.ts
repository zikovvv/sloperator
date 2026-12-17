import { describe, expect, it } from 'vitest'
import { artifactQuote, formatQuote, parseQuote, withQuotes } from '../shared/quotes.ts'
import { hunkLines } from '../src/lib/quote.ts'

describe('formatQuote', () => {
  it('names the source on the first line and quotes the rest, tidied', () => {
    expect(formatQuote('Claude said', '\n\n  first  \r\n\n\n\nthird\n\n')).toBe('> [Claude said]\n>   first\n>\n> third')
    expect(formatQuote('you said earlier', 'one')).toBe('> [you said earlier]\n> one')
  })
  it('keeps a long quote short, saying how much it left out', () => {
    const long = Array.from({ length: 5 }, (_, index) => `line ${index + 1}`).join('\n')
    expect(formatQuote('x', long, 3)).toBe('> [x]\n> line 1\n> line 2\n> line 3\n> … 2 more lines')
    expect(formatQuote('x', long, 5).split('\n')).toHaveLength(6)
  })
})

describe('withQuotes', () => {
  it('puts the quotes before the words, all of what one is from when asked, and what was said about it', () => {
    expect(withQuotes([], 'hi')).toBe('hi')
    expect(withQuotes([{ label: 'a', text: 'b' }, { label: 'a.py:3', text: 'x = 1', note: 'why?' }], 'so')).toBe('> [a]\n> b\n\n> [a.py:3]\n> x = 1\n\nwhy?\n\nso')
    const reply = { label: 'Claude said', text: 'two', whole: 'one\ntwo\nthree' }
    expect(withQuotes([reply], '')).toBe('> [Claude said]\n> two')
    expect(withQuotes([{ ...reply, full: true }], 'hm')).toBe('> [Claude said]\n> two\n\n> [Claude said: all of it]\n> one\n> two\n> three\n\nhm')
    expect(withQuotes([{ label: 'a', text: 'b', full: true }], 'hm')).toBe('> [a]\n> b\n\nhm')
    expect(withQuotes([{ ...reply, full: true, whole: 'x'.repeat(20_005) }], '')).toContain('> … 5 more characters')
  })
  it('keeps a slash command first', () => {
    expect(withQuotes([{ label: 'a', text: 'b' }], '/review this')).toBe('/review this\n\n> [a]\n> b')
  })
})

describe('a quote from outside', () => {
  it('is one with a label and a text, on one line of label', () => {
    expect(parseQuote({ label: 'Claude\nsaid', text: 'x', whole: 'xyz', note: 'ignored' })).toEqual({ label: 'Claude said', text: 'x', whole: 'xyz' })
    expect(parseQuote({ label: 'a', text: 'x', whole: 3 })).toEqual({ label: 'a', text: 'x' })
    for (const value of [null, undefined, 'x', { label: 'a' }, { label: 3, text: 'x' }, { label: 'a', text: '  ' }]) expect(parseQuote(value)).toBeNull()
  })
})

describe('an artifact as a quote', () => {
  const artifact = { title: 'GPU use', description: 'What is running', command: 'x', content: 'unused', last: { output: ' 3 pods \n' } } as any
  it('says what it is for and what it shows now, the rest on request', () => {
    expect(artifactQuote(artifact)).toEqual({ label: 'artifact "GPU use"', text: 'What is running\n\n3 pods' })
    expect(artifactQuote({ ...artifact, last: null, description: '' })).toEqual({ label: 'artifact "GPU use"', text: 'It shows nothing yet.' })
    const long = artifactQuote({ ...artifact, command: null, content: 'y'.repeat(3000) })
    expect([long.text.length, long.whole!.length]).toEqual([2000 + 'What is running\n\n'.length, 3000])
  })
})

describe('hunkLines', () => {
  const modified = (line: number) => `m${line}`
  const original = (line: number) => `o${line}`
  const changes = [
    { originalStartLineNumber: 3, originalEndLineNumber: 4, modifiedStartLineNumber: 2, modifiedEndLineNumber: 0 },   // o3-o4 deleted after m2
    { originalStartLineNumber: 6, originalEndLineNumber: 6, modifiedStartLineNumber: 4, modifiedEndLineNumber: 5 },   // o6 became m4-m5
    { originalStartLineNumber: 8, originalEndLineNumber: 0, modifiedStartLineNumber: 7, modifiedEndLineNumber: 7 },   // m7 inserted
  ]
  it('shows a selection of the new side as the hunk the inline diff draws', () => {
    expect(hunkLines(1, 7, changes, modified, original)).toEqual([
      '  m1', '  m2', '- o3', '- o4', '  m3', '- o6', '+ m4', '+ m5', '  m6', '+ m7',
    ])
  })
  it('takes the lines deleted after a selected line, not the ones above the selection', () => {
    expect(hunkLines(2, 2, changes, modified, original)).toEqual(['  m2', '- o3', '- o4'])
    expect(hunkLines(3, 3, changes, modified, original)).toEqual(['  m3'])
    expect(hunkLines(5, 5, changes, modified, original)).toEqual(['+ m5'])
    expect(hunkLines(1, 1, [], modified, original)).toEqual(['  m1'])
  })
})
