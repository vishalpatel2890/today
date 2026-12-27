import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker'
import type { User } from '@supabase/supabase-js'
import { createCalendar, isTimeZone } from './dates'
import { READS, reply } from './reply'
import { createStore, type TodayClient } from './store'
import { registerTaskTools } from './taskTools'
import { registerTimeTools } from './timeTools'

const INSTRUCTIONS = `Manage the user's Today app: tasks, notes, categories and time tracking.
Tasks are shown in Today (due today or overdue), Tomorrow or Deferred (later, or no date) depending only on their date.
Tools take ids: find a task with list_tasks (it has a search) before changing it. Changes sync to the user's devices.
A task's notes belong to the user. What you want to remember about a task goes in its context, with set_task_context.`

/** An MCP server acting for one signed-in user */
export const createServer = (supabase: TodayClient, user: User): McpServer => {
  const server = new McpServer(
    { name: 'today', version: '0.1.0' },
    // The default validator generates code at runtime, which Workers don't allow
    { instructions: INSTRUCTIONS, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() }
  )
  const store = createStore(supabase, user.id)

  // Saved by the app (see useAuth), since the server can't tell where the user is
  const savedTimeZone: unknown = user.user_metadata?.time_zone
  const calendar = createCalendar(isTimeZone(savedTimeZone) ? savedTimeZone : 'UTC')

  server.registerTool('get_account', {
    title: 'Get account',
    description: 'The signed-in Today account, and the date and time zone used for "today" and "tomorrow".',
    annotations: READS,
  }, async () => reply({
    email: user.email,
    today: calendar.today(),
    time_zone: calendar.timeZone,
    ...(isTimeZone(savedTimeZone) ? {} : {
      note: 'The time zone is not known yet, so UTC is used. Opening the Today app while signed in saves it.',
    }),
  }))

  registerTaskTools(server, store, calendar)
  registerTimeTools(server, store, calendar)
  return server
}
