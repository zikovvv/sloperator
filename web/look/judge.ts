// A Claude with vision looks at every screenshot of the look check; one FAIL blocks promotion (scripts/prod.sh).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CLI_ENV, MODEL } from './setup.ts'

const DESIGN = `How Sloperator's Spaces must look (the design page and the task rows):
- Windows on a dark themed screen by default; a page inside a window wears the app's theme, never a white page.
- No session or chat windows in the normal flow: asks open answer windows, which are HTML pages edited in place.
- A window waiting for its first answer is small (about the ask box) with an animated thinking line; answered, it grows to its page.
- Changes: new text tinted green; removed text only as ONE small closed "N lines removed" block on top. Never stacks of red or pink cards.
- A failed turn says why in red with Retry. Nothing stays on "thinking" forever.
- Readable contrast everywhere, nothing clipped or overflowing, no blank or white areas, no overlapping controls.
- A long page scrolls inside its window: text continuing below the window's ask field is normal, not clipping.`

const dir = resolve(process.argv[2])
const flowFailed = process.argv[3] !== undefined && process.argv[3] !== '0'
const steps: Array<{ step: string; file: string; expect: string; must?: string[] }> = existsSync(join(dir, 'steps.json')) ? JSON.parse(readFileSync(join(dir, 'steps.json'), 'utf8')) : []
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

let said = ''
if (steps.length) {
  const prompt = `You are a strict visual reviewer of an app's screenshots. ${DESIGN}

Read each screenshot below with the Read tool and judge it against the rules above and its own expectation. Fail anything that looks broken:
blank or white areas, stuck states, overflow or clipping, unreadable contrast, stacks of noise, missing controls, or a mismatch with the design.
${steps.map((step) => `- step "${step.step}", file ${step.file}: ${step.expect}${step.must?.length ? `\n  Must be visible, each one: ${step.must.map((item) => `[${item}]`).join(' ')}` : ''}`).join('\n')}

Be strict. Check every "must be visible" item one by one: if any is missing, cut off or unreadable, the step FAILS and the reason names what is missing.
Never PASS a step while noting that something it needs is not there.

Answer with exactly one line per step and nothing else, in this form:
PASS <step> | <one short reason>
FAIL <step> | <one short reason>`
  try {
    said = execFileSync('claude', ['-p', prompt, '--model', MODEL, '--allowedTools', 'Read', '--add-dir', dir], { encoding: 'utf8', timeout: 300_000, maxBuffer: 1 << 22, env: CLI_ENV })
  } catch (error) {
    said = `(the judge did not run: ${String((error as Error).message).slice(0, 300)}; run \`claude\`, then /login, if it is signed out)`
  }
}
const lines = said.split('\n').map((line) => line.match(/^\s*\**\s*(PASS|FAIL)\**\s+"?([\w-]+)"?\s*\|\s*(.+)$/)).filter((match) => match !== null)
const judged = steps.map((step) => {
  const line = lines.find((match) => match[2] === step.step)
  return { step: step.step, file: step.file, verdict: line?.[1] ?? 'FAIL', reason: line?.[3].trim() ?? `no verdict from the judge: ${said.slice(0, 200)}` }
})
if (flowFailed) judged.push({ step: 'flow', file: '', verdict: 'FAIL', reason: 'the flow stopped before its last step: see the Playwright output above' })
if (!judged.length) judged.push({ step: 'flow', file: '', verdict: 'FAIL', reason: 'no screenshots were taken' })
const pass = judged.every((entry) => entry.verdict === 'PASS')
const clean = git('status', '--porcelain', '--', '.', ':!look-results') === ''
const verdict = { commit: git('rev-parse', 'HEAD'), clean, at: new Date().toISOString(), dir, pass, steps: judged }
writeFileSync(join(dir, 'verdict.json'), JSON.stringify(verdict, null, 1))
writeFileSync(resolve('look-results/verdict.json'), JSON.stringify(verdict, null, 1))
for (const entry of judged) console.log(`${entry.verdict}  ${entry.step.padEnd(15)} ${entry.reason}${entry.file ? `\n      ${entry.file}` : ''}`)
console.log(`look check: ${pass ? 'PASS' : 'FAIL'} on ${verdict.commit.slice(0, 7)}${clean ? '' : ' (uncommitted changes: it cannot clear a promotion)'}`)
process.exit(pass ? 0 : 1)
