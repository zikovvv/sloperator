/** What a terminal's output reads like: no colours, what was cleared or written over is gone. */
export function plainOutput(raw: string, lines = 40): string {
  return raw.split(/\x1b\[2J|\x1bc/).at(-1)!
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()][0-9A-Z]|\x1b./g, '')
    .replace(/\r\n/g, '\n').split('\n')
    .map((line) => { while (/[^\x08]\x08/.test(line)) line = line.replace(/[^\x08]\x08/g, ''); return line.split('\r').findLast((part) => part.trim()) ?? '' })
    .join('\n').replace(/\n+$/, '').split('\n').slice(-lines).join('\n')
}
