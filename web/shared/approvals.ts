/** What "Always" covers: that very command where one is run, messages to that very session, any use of another tool. */
export function approvalRule(toolName: string, input: unknown): string {
  const { command, session } = (input ?? {}) as { command?: unknown; session?: unknown }
  if (command !== undefined || isShell(toolName)) return `${toolName}: ${typeof command === 'string' ? command : JSON.stringify(command ?? input)}`
  return toolName.endsWith('__send_message') ? `${toolName}: to ${String(session)}` : toolName
}

/** The same request again: the same shell command, whatever it is said to be for, or the same input in any order. */
export function sameRequest(toolName: string, input: unknown): string {
  if (isShell(toolName)) return approvalRule(toolName, input)
  const fields = input && typeof input === 'object' ? Object.entries(input).sort(([a], [b]) => (a < b ? -1 : 1)) : input
  return `${toolName} ${JSON.stringify(fields)}`
}

/** A tool's name as people read it: without the server an MCP tool comes from. */
export const toolLabel = (toolName: string) => (toolName.startsWith('mcp__') ? toolName.replace(/^mcp__.+?__/, '').replaceAll('_', ' ') : toolName)

const isShell = (toolName: string) => toolName === 'Bash' || toolName === 'shell'
