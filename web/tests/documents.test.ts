import { describe, expect, it } from 'vitest'
import { documentOf, documentRef, headingSlug, isMarkdown, linkedPath, pathWithin } from '../shared/documents.ts'

describe('documents', () => {
  it('knows a markdown file by its name', () => {
    expect(['a.md', 'docs/B.MD', 'c.markdown', 'd.mdx', 'md', 'e.md.txt'].filter(isMarkdown)).toEqual(['a.md', 'docs/B.MD', 'c.markdown'])
  })

  it('follows a link from the document it stands in, and never out of the project', () => {
    expect(linkedPath('docs/guide/one.md', 'two.md')).toBe('docs/guide/two.md')
    expect(linkedPath('docs/guide/one.md', './../api.md#auth')).toBe('docs/api.md')
    expect(linkedPath('docs/guide/one.md', '/README.md')).toBe('README.md')
    expect(linkedPath('one.md', 'a%20b.md')).toBe('a b.md')
    expect(linkedPath('one.md', '100%.md')).toBe('100%.md')
    expect(linkedPath('docs/one.md', '../../secret.md')).toBeNull()
    expect(linkedPath('', '%2e%2e/secret.md')).toBeNull()
    expect(linkedPath('one.md', 'mailto:a@example.com')).toBeNull()
    expect(linkedPath('src/one.md', 'app.py:12')).toBe('src/app.py:12')
    expect(pathWithin('', '100%25.md')).toBe('100%25.md')   // a name as it is on disk
  })

  it('names a heading as GitHub does', () => {
    expect(headingSlug('The `run` command, in short')).toBe('the-run-command-in-short')
    expect(headingSlug('**Über** uns: snake_case')).toBe('über-uns-snake_case')
  })

  it('keeps the checkout and the path in one ref', () => {
    expect(documentOf(documentRef('w1', 'docs/a:b.md'))).toEqual({ worktreeID: 'w1', path: 'docs/a:b.md' })
    expect([null, '', 'w1', 'w1:', ':a.md'].map(documentOf)).toEqual([null, null, null, null, null])
  })
})
