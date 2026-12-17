/** Monaco's line change: a range on each side, where 0 as the end means that side has no lines. */
export interface LineChange {
  originalStartLineNumber: number
  originalEndLineNumber: number
  modifiedStartLineNumber: number
  modifiedEndLineNumber: number
}

/**
 * Lines `from`–`to` of the new side of a diff as one hunk, the way the inline view shows them: the
 * old lines a change replaced above its new ones, the lines deleted after a selected line below
 * it, `-` and `+` in the margin, two spaces for what did not change.
 */
export function hunkLines(
  from: number, to: number, changes: LineChange[],
  modified: (line: number) => string, original: (line: number) => string,
): string[] {
  const out: string[] = []
  const removedAt = (anchor: number, pureDeletion: boolean) => {
    for (const change of changes) {
      if (change.originalEndLineNumber === 0) continue   // nothing was removed by a pure insertion
      if ((change.modifiedEndLineNumber === 0) !== pureDeletion || change.modifiedStartLineNumber !== anchor) continue
      for (let line = change.originalStartLineNumber; line <= change.originalEndLineNumber; line += 1) out.push(`- ${original(line)}`)
    }
  }
  for (let line = from; line <= to; line += 1) {
    if (line > from) removedAt(line - 1, true)
    removedAt(line, false)
    const added = changes.some((change) =>
      change.modifiedEndLineNumber > 0 && line >= change.modifiedStartLineNumber && line <= change.modifiedEndLineNumber)
    out.push(`${added ? '+' : ' '} ${modified(line)}`)
  }
  removedAt(to, true)
  return out
}
