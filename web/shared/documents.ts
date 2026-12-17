/** Files shown as a page: which they are, where their links lead, and how a window names one. */
export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path)

export function decoded(link: string): string {
  try { return decodeURIComponent(link) } catch { return link }   // a stray % is part of the name
}

/** A link in a document as a path of the project: from the document's own folder, or the project's with a leading slash. Null leads out of it. */
export function linkedPath(from: string, href: string): string | null {
  if (/^[a-z][\w+-]*:(?!\d)/i.test(href)) return null   // mailto: and the like
  return pathWithin(from, decoded(href.split('#')[0]))
}

/** A path as written in the file at `from`, as one of the project. Null when it is outside. */
export function pathWithin(from: string, target: string): string | null {
  const parts = target.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const part of target.split('/')) {
    if (!part || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

/** The name GitHub gives a heading, which a link inside the document asks for. */
export const headingSlug = (text: string) => text.toLowerCase().replace(/[`*~]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')

/** A document's window keeps its checkout and its path there in `ref`. */
export const documentRef = (worktreeID: string, path: string) => `${worktreeID}:${path}`
export function documentOf(ref: string | null): { worktreeID: string; path: string } | null {
  const at = ref?.indexOf(':') ?? -1
  return at > 0 && at < ref!.length - 1 ? { worktreeID: ref!.slice(0, at), path: ref!.slice(at + 1) } : null
}
