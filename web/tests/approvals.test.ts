import { describe, expect, it } from 'vitest'
import { approvalRule, sameRequest, toolLabel } from '../shared/approvals.ts'

describe('what an approval covers', () => {
  it('a shell command is that very command; any other tool is the tool', () => {
    expect(approvalRule('Bash', { command: 'ls', description: 'List' })).toBe('Bash: ls')
    expect(approvalRule('shell', { command: ['ls', '-l'] })).toBe('shell: ["ls","-l"]')
    expect(approvalRule('Bash', null)).toBe('Bash: null')
    expect(approvalRule('Edit', null)).toBe('Edit')
  })
  it('a tool of the app that runs a command, or speaks to another session, is covered for that command or session only', () => {
    expect(approvalRule('mcp__orchestrator__add_artifact', { title: 'Pods', command: 'echo 2' })).toBe('mcp__orchestrator__add_artifact: echo 2')
    expect(approvalRule('mcp__orchestrator__add_artifact', { title: 'Pods', watcher: 'x' })).toBe('mcp__orchestrator__add_artifact')
    expect(approvalRule('mcp__orchestrator__send_message', { session: 'Fixer', text: 'hi' })).toBe('mcp__orchestrator__send_message: to Fixer')
  })
  it('the same request is the same whatever order its fields come in, or how a command is described', () => {
    expect(sameRequest('x', { b: 1, a: 2 })).toBe(sameRequest('x', { a: 2, b: 1 }))
    expect(sameRequest('x', { a: 1 })).not.toBe(sameRequest('x', { a: 2 }))
    expect(sameRequest('x', null)).toBe('x null')
    expect(sameRequest('Bash', { command: 'ls', description: 'a' })).toBe(sameRequest('Bash', { command: 'ls', description: 'b' }))
  })
  it('a tool is named without its server', () => {
    expect(toolLabel('mcp__orchestrator__add_artifact')).toBe('add artifact')
    expect(toolLabel('mcp__claude_ai__read')).toBe('read')
    expect(toolLabel('Bash')).toBe('Bash')
  })
})
