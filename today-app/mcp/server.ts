import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { format } from 'date-fns'
import { requireUser, type TodayClient } from './account'
import type { FileStore } from './files'
import { READS, reply } from './reply'
import { createStore } from './store'
import { registerTaskTools } from './taskTools'
import { registerTimeTools } from './timeTools'

const INSTRUCTIONS = `Manage the user's Today app: tasks, notes, categories and time tracking.
Tasks are shown in Today (due today or overdue), Tomorrow or Deferred (later, or no date) depending only on their date.
Tools take ids: find a task with list_tasks (it has a search) before changing it. Changes sync to the user's devices.`

export const createServer = (supabase: TodayClient, files: FileStore): McpServer => {
  const server = new McpServer({ name: 'today', version: '0.1.0' }, { instructions: INSTRUCTIONS })
  const store = createStore(supabase)

  server.registerTool('get_account', {
    title: 'Get account',
    description: 'The signed-in Today account, and the date and time zone used for "today" and "tomorrow".',
    annotations: READS,
  }, async () => {
    const user = await requireUser(supabase)
    return reply({
      email: user.email,
      today: format(new Date(), 'yyyy-MM-dd'),
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  })

  registerTaskTools(server, store)
  registerTimeTools(server, store, files)
  return server
}
