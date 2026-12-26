import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { endOfDay, format, isWithinInterval, parseISO, startOfDay } from 'date-fns'
import { z } from 'zod'
import { computeInsights, type InsightFilters } from '../src/lib/insights'
import { formatDurationSummary, getDateRangeForPreset } from '../src/lib/timeFormatters'
import type { ActiveSession, TimeEntry } from '../src/types/timeTracking'
import { daySchema, spanOnDay } from './dates'
import type { FileStore } from './files'
import { ADDS, CHANGES, DELETES, READS, reply } from './reply'
import type { Store } from './store'

/** entryId is chosen at the start, so stopping twice can never save the session twice */
type Timer = ActiveSession & { entryId: string }

const timerFile = (userId: string) => `timer-${userId}.json`

const entryId = z.guid().describe('Time entry id, from list_time_entries')
const trackedTaskId = z.guid().describe('Task id, from list_tasks')
const minutes = z.number().int().min(1).max(23 * 60 + 59).describe('Duration in minutes')
const pastDay = daySchema.refine(
  day => day <= format(new Date(), 'yyyy-MM-dd'),
  'The date cannot be in the future'
)

const periodInputs = {
  period: z.enum(['today', 'yesterday', 'week', 'month', 'all']).default('week')
    .describe('"week" starts on Sunday; ignored if from or to is given'),
  from: daySchema.optional().describe('First day, YYYY-MM-DD'),
  to: daySchema.optional().describe('Last day, YYYY-MM-DD; today if left out'),
}

type Period = { period: 'today' | 'yesterday' | 'week' | 'month' | 'all'; from?: string; to?: string }

const periodToFilters = ({ period, from, to }: Period): InsightFilters => {
  if (!from && !to) return { datePreset: period }
  const customRange = {
    start: from ? parseISO(from) : new Date(0),
    end: to ? parseISO(to) : new Date(),
  }
  if (startOfDay(customRange.start) > endOfDay(customRange.end)) throw new Error('"from" is after "to"')
  return { datePreset: null, customRange }
}

const summarize = (entry: TimeEntry) => ({
  id: entry.id,
  task_id: entry.task_id,
  task_name: entry.task_name,
  date: entry.date,
  start_time: entry.start_time,
  end_time: entry.end_time,
  duration: formatDurationSummary(entry.duration),
  minutes: Math.round(entry.duration / 60_000),
})

export const registerTimeTools = (server: McpServer, store: Store, files: FileStore) => {
  const readTimer = async (): Promise<Timer | null> => {
    const raw = files.read(timerFile(await store.userId()))
    return raw ? (JSON.parse(raw) as Timer) : null
  }

  const describeTimer = (timer: Timer) => ({
    running: true,
    task_id: timer.taskId,
    task_name: timer.taskName,
    started_at: timer.startTime,
    elapsed: formatDurationSummary(Date.now() - Date.parse(timer.startTime)),
  })

  server.registerTool('get_timer', {
    title: 'Get timer',
    description:
      'The timer started with start_timer, if one is running. A timer started in the Today app is only known to that device and is not visible here.',
    annotations: READS,
  }, async () => {
    const timer = await readTimer()
    return reply(timer ? describeTimer(timer) : { running: false })
  })

  server.registerTool('start_timer', {
    title: 'Start timer',
    description:
      'Start tracking time on a task. The running timer is not shown in the Today app; the time entry appears there once stop_timer saves it.',
    inputSchema: { task_id: trackedTaskId },
    annotations: ADDS,
  }, async ({ task_id }) => {
    const task = await store.getTask(task_id)
    const timer: Timer = {
      entryId: crypto.randomUUID(),
      taskId: task.id,
      taskName: task.text,
      startTime: new Date().toISOString(),
    }
    if (!files.create(timerFile(await store.userId()), JSON.stringify(timer))) {
      const running = await readTimer()
      throw new Error(`A timer is already running${running ? ` on "${running.taskName}"` : ''}. Stop it first.`)
    }
    return reply(describeTimer(timer))
  })

  server.registerTool('stop_timer', {
    title: 'Stop timer',
    description: 'Stop the running timer and save it as a time entry.',
    annotations: ADDS,
  }, async () => {
    const timer = await readTimer()
    if (!timer) throw new Error('No timer is running')

    const start = parseISO(timer.startTime)
    const end = new Date()
    const entry = await store.insertTimeEntry({
      id: timer.entryId,
      task_id: timer.taskId,
      task_name: timer.taskName,
      start_time: timer.startTime,
      end_time: end.toISOString(),
      duration: end.getTime() - start.getTime(),
      date: format(start, 'yyyy-MM-dd'),
    })
    // Only once it is saved, so nothing is lost when offline
    files.remove(timerFile(await store.userId()))
    return reply({ saved: summarize(entry) })
  })

  server.registerTool('list_time_entries', {
    title: 'List time entries',
    description: 'Tracked time entries, newest first.',
    inputSchema: {
      ...periodInputs,
      task_id: trackedTaskId.optional(),
      limit: z.number().int().min(1).max(500).default(100),
    },
    annotations: READS,
  }, async ({ task_id, limit, ...period }) => {
    const { datePreset, customRange } = periodToFilters(period)
    const range = customRange
      ? { start: startOfDay(customRange.start), end: endOfDay(customRange.end) }
      : getDateRangeForPreset(datePreset ?? null)
    const matches = (await store.listTimeEntries()).filter(entry =>
      (!range || isWithinInterval(parseISO(entry.start_time), range)) &&
      (!task_id || entry.task_id === task_id)
    )
    return reply({ total: matches.length, entries: matches.slice(0, limit).map(summarize) })
  })

  server.registerTool('add_time_entry', {
    title: 'Add time entry',
    description: 'Record time spent on a task without using the timer.',
    inputSchema: {
      task_id: trackedTaskId,
      minutes,
      date: pastDay.optional().describe('YYYY-MM-DD; today if left out'),
    },
    annotations: ADDS,
  }, async ({ task_id, minutes, date }) => {
    const task = await store.getTask(task_id)
    return reply({ saved: summarize(await store.insertTimeEntry({
      id: crypto.randomUUID(),
      task_id: task.id,
      task_name: task.text,
      ...spanOnDay(date ?? format(new Date(), 'yyyy-MM-dd'), minutes * 60_000),
    })) })
  })

  server.registerTool('update_time_entry', {
    title: 'Update time entry',
    description:
      'Change the task, displayed name, duration or date of a time entry; fields left out stay as they are. A new date sets the start time to midnight, as in the app.',
    inputSchema: {
      id: entryId,
      task_id: trackedTaskId.optional(),
      task_name: z.string().trim().min(1).optional().describe('Displayed name; the text of the new task if left out'),
      minutes: minutes.optional(),
      date: pastDay.optional(),
    },
    annotations: CHANGES,
  }, async ({ id, task_id, task_name, minutes, date }) => {
    const entry = await store.getTimeEntry(id)
    const changes: Partial<TimeEntry> = {}
    if (task_id) {
      changes.task_id = task_id
      changes.task_name = (await store.getTask(task_id)).text
    }
    if (task_name) changes.task_name = task_name

    const duration = minutes ? minutes * 60_000 : entry.duration
    if (date && date !== entry.date) {
      Object.assign(changes, spanOnDay(date, duration))
    } else if (minutes) {
      changes.duration = duration
      changes.end_time = new Date(Date.parse(entry.start_time) + duration).toISOString()
    }
    if (Object.keys(changes).length === 0) return reply(summarize(entry))
    return reply(summarize(await store.updateTimeEntry(id, changes)))
  })

  server.registerTool('delete_time_entry', {
    title: 'Delete time entry',
    description: 'Permanently delete a time entry.',
    inputSchema: { id: entryId },
    annotations: DELETES,
  }, async ({ id }) => reply({ deleted: summarize(await store.deleteTimeEntry(id)) }))

  server.registerTool('get_time_insights', {
    title: 'Get time insights',
    description: 'Total tracked time, average per tracked day, and breakdowns by task and by day.',
    inputSchema: {
      ...periodInputs,
      task_ids: z.array(trackedTaskId).optional().describe('Only these tasks'),
      category: z.string().optional().describe('Only tasks in this category'),
    },
    annotations: READS,
  }, async ({ task_ids, category, ...period }) => {
    const filters: InsightFilters = { ...periodToFilters(period), taskIds: task_ids }
    if (category) {
      const lowerCase = category.toLowerCase()
      const tasks = await store.listTasks()
      filters.category = lowerCase
      filters.taskCategories = new Map(tasks.map(t => [t.id, t.category?.toLowerCase() ?? null]))
    }
    const insights = computeInsights(await store.listTimeEntries(), filters)
    return reply({
      total: formatDurationSummary(insights.totalWeek),
      average_per_day: formatDurationSummary(insights.avgPerDay),
      by_task: insights.byTask.map(t => ({
        task_id: t.taskId, task_name: t.taskName, duration: formatDurationSummary(t.duration),
      })),
      by_date: insights.byDate.map(d => ({ date: d.date, duration: formatDurationSummary(d.duration) })),
    })
  })
}
