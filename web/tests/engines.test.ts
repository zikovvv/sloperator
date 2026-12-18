import { describe, expect, it } from 'vitest'
import { claudeArgs, codexArgs } from '../server/engines.ts'
import type { Session } from '../shared/types.ts'

const session = (overrides: Partial<Session> = {}): Session => ({
  id: 's', worktreeID: 'w', title: 't', engine: 'codex', accessMode: 'edits', steeringMode: 'steer',
  model: null, effort: null, claudeSessionID: null, codexThreadID: null,
  isPinned: false, isArchived: false,
  totalCostUSD: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ...overrides,
})

describe('codexArgs', () => {
  it('puts every option before the resume subcommand', () => {
    const args = codexArgs(session({ effort: 'high', model: 'gpt-5' }), 'hi', 'thread-1')
    const resumeAt = args.indexOf('resume')
    expect(resumeAt).toBeGreaterThan(0)
    for (const flag of ['--sandbox', '--model', '-c', '--json']) {
      expect(args.lastIndexOf(flag)).toBeLessThan(resumeAt)
    }
    expect(args.slice(resumeAt)).toEqual(['resume', 'thread-1', 'hi'])
  })

  it('reads CLAUDE.md natively and never AGENTS.md', () => {
    const args = codexArgs(session(), 'hi', null)
    expect(args).toContain('project_doc_fallback_filenames=["CLAUDE.md"]')
    const fallback = args.find((arg) => arg.startsWith('project_doc_fallback_filenames'))
    expect(fallback).not.toMatch(/AGENTS/)
  })

  it('offers Codex the orchestrator\'s own tools but not the permission host, before any subcommand', () => {
    const args = codexArgs(session(), 'hi', 'thread-1', 'http://127.0.0.1:1/mcp/tok')
    const url = args.indexOf('mcp_servers.orchestrator.url="http://127.0.0.1:1/mcp/tok"')
    expect(args[url - 1]).toBe('-c')
    const enabled = args.find((arg) => arg.startsWith('mcp_servers.orchestrator.enabled_tools='))!
    expect(args[args.indexOf(enabled) - 1]).toBe('-c')
    expect(JSON.parse(enabled.split('=')[1])).toEqual(['rename_session', 'list_workspace', 'update_session', 'update_worktree',
      'create_session', 'create_worktree', 'manage_folder', 'manage_stack', 'list_board', 'update_board', 'add_presentation', 'read_session', 'session_activity', 'list_running', 'send_message', 'stop_session', 'retire_session', 'worktree_changes', 'list_pull_requests', 'open_pull_request', 'create_project', 'list_claude_sessions', 'import_claude_sessions', 'add_project', 'get_settings', 'update_settings', 'list_workspaces', 'workspace_board', 'set_card', 'set_brief', 'create_workspace', 'arrange_screen', 'add_artifact', 'update_artifact', 'read_asks', 'remove_artifact', 'open_review', 'notify', 'read_window', 'place_window', 'start_subsession'])
    expect(args[args.indexOf('mcp_servers.orchestrator.default_tools_approval_mode="approve"') - 1]).toBe('-c')   // nobody to ask in exec
    expect(args).toContain('mcp_servers.orchestrator.tool_timeout_sec=86460')   // a change the person is asked about waits for them
    expect(url).toBeLessThan(args.indexOf('resume'))
    expect(codexArgs(session(), 'hi', null).some((arg) => arg.startsWith('mcp_servers'))).toBe(false)
  })

  it('maps access modes to sandboxes', () => {
    expect(codexArgs(session({ accessMode: 'safe' }), 'p', null)).toContain('read-only')
    expect(codexArgs(session({ accessMode: 'edits' }), 'p', null)).toContain('workspace-write')
    expect(codexArgs(session({ accessMode: 'full' }), 'p', null))
      .toContain('--dangerously-bypass-approvals-and-sandbox')
  })
})

describe('claudeArgs', () => {
  it('resumes by id, otherwise pins a fresh session id', () => {
    expect(claudeArgs(session({ engine: 'claude' }), 'old', 'new')).toContain('--resume')
    const fresh = claudeArgs(session({ engine: 'claude' }), null, 'new')
    expect(fresh).toContain('--session-id')
    expect(fresh).not.toContain('--resume')
    // Messages come over stdin, one line each, so the process outlives a turn.
    expect(fresh.slice(0, 5)).toEqual(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json'])
    expect(fresh).not.toContain('p')
  })
})
