import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'

export const reply = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
})

/** Hints that let clients decide which calls need the user's approval */
export const READS: ToolAnnotations = { readOnlyHint: true, openWorldHint: false }
export const ADDS: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
export const CHANGES: ToolAnnotations = { ...ADDS, idempotentHint: true }
export const DELETES: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
