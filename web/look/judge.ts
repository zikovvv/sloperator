// A Claude with vision looks at every screenshot of the look check; one FAIL blocks promotion (scripts/prod.sh).
import { execFile, execFileSync } from 'node:child_process'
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
- A long page scrolls inside its window: text continuing below the window's ask field is normal, not clipping.
- A page may colour its own words (a red "bad" column beside a green "good" one): only a green-tinted background or bar marks new text, and only the fold marks removals.
- Windows are on a desktop: a newer window may sit over part of an older one's page, so long as no title bar or button row is covered; a quote box may cover the content below the paragraph it quotes.`

const dir = resolve(process.argv[2])
const flowFailed = process.argv[3] !== undefined && process.argv[3] !== '0'
const steps: Array<{ step: string; file: string; expect: string; must?: string[] }> = existsSync(join(dir, 'steps.json')) ? JSON.parse(readFileSync(join(dir, 'steps.json'), 'utf8')) : []
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

// One call per screenshot: judged together, the model mixed up which screenshot was which.
const judgeOne = (step: (typeof steps)[number]) => new Promise<{ step: string; file: string; verdict: string; reason: string }>((done) => {
  const prompt = `You are a strict visual reviewer of an app's screenshot. ${DESIGN}

Read the screenshot ${step.file} with the Read tool (only that file) and judge it against the rules above and its expectation: ${step.expect}
${step.must?.length ? `Must be visible, each one: ${step.must.map((item) => `[${item}]`).join(' ')}\n` : ''}Fail anything that looks broken: blank or white areas, stuck states, overflow or clipping, unreadable contrast, stacks of noise, missing controls, or a mismatch with the design.
Be strict. Check every "must be visible" item one by one: if any is missing, cut off or unreadable, it FAILS and the reason names what is missing.
Never PASS while noting that something it needs is not there.

Answer with exactly one line and nothing else, in this form:
PASS ${step.step} | <one short reason>
FAIL ${step.step} | <one short reason>`
  execFile('claude', ['-p', prompt, '--model', MODEL, '--allowedTools', 'Read', '--add-dir', dir], { encoding: 'utf8', timeout: 300_000, maxBuffer: 1 << 22, env: CLI_ENV }, (error, said) => {
    const line = String(said ?? '').split('\n').map((text) => text.match(/^\s*\**\s*(PASS|FAIL)\**\s+"?([\w-]+)"?\s*\|\s*(.+)$/)).find((match) => match?.[2] === step.step)
    const why = error ? `the judge did not run: ${String(error.message).slice(0, 200)}; run \`claude\`, then /login, if it is signed out` : `no verdict from the judge: ${String(said).slice(0, 200)}`
    done({ step: step.step, file: step.file, verdict: line?.[1] ?? 'FAIL', reason: line?.[3].trim() ?? why })
  })
})
const judged: Array<{ step: string; file: string; verdict: string; reason: string }> = []
for (let at = 0; at < steps.length; at += 5) judged.push(...await Promise.all(steps.slice(at, at + 5).map(judgeOne)))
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
