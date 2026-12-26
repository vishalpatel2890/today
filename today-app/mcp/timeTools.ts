import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { endOfDay, isWithinInterval, startOfDay } from 'date-fns'
import { z } from 'zod'
import { computeInsights, type InsightFilters } from '../src/lib/insights'
import { formatDurationSummary, getDateRangeForPreset } from '../src/lib/timeFormatters'
import type { TimeEntry } from '../src/types/timeTracking'
import { daySchema, type Calendar } from './dates'
import { ADDS, CHANGES, DELETES, READS, reply } from './reply'
import type { Store, Timer } from './store'

const entryId = z.guid().describe('Time entry id, from list_time_entries')
const trackedTaskId = z.guid().describe('Task id, from list_tasks')
const minutes = z.number().int().min(1).max(23 * 60 + 59).describe('Duration in minutes')

const periodInputs = {
  period: z.enum(['today', 'yesterday', 'week', 'month', 'all']).default('week')
    .describe('"week" starts on Sunday; ignored if from or to is given'),
  from: daySchema.optional().describe('First day, YYYY-MM-DD'),
  to: daySchema.optional().describe('Last day, YYYY-MM-DD; today if left out'),
}

type Period = { period: 'today' | 'yesterday' | 'week' | 'month' | 'all'; from?: string; to?: string }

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

export const registerTimeTools = (server: McpServer, store: Store, calendar: Calendar) => {
  const periodToFilters = ({ period, from, to }: Period): InsightFilters => {
    if (!from && !to) return { datePreset: period }
    const customRange = {
      start: from ? calendar.parse(from) : new Date(0),
      end: to ? calendar.parse(to) : calendar.now(),
    }
    if (calendar.toDay(customRange.start.toISOString()) > calendar.toDay(customRange.end.toISOString())) {
      throw new Error('"from" is after "to"')
    }
    return { datePreset: null, customRange }
  }

  const checkNotInFuture = (date: string | undefined) => {
    if (date && date > calendar.today()) throw new Error('The date cannot be in the future')
  }

  const describeTimer = (timer: Timer) => ({
    running: true,
    task_id: timer.task_id,
    task_name: timer.task_name,
    started_at: timer.start_time,
    elapsed: formatDurationSummary(Date.now() - Date.parse(timer.start_time)),
  })

  server.registerTool('get_timer', {
    title: 'Get timer',
    description:
      'The timer started with start_timer, if one is running. A timer started in the Today app is only known to that device and is not visible here.',
    annotations: READS,
  }, async () => {
    const timer = await store.getTimer()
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
    const timer = await store.startTimer({
      entry_id: crypto.randomUUID(),
      task_id: task.id,
      task_name: task.text,
      start_time: new Date().toISOString(),
    })
    if (!timer) {
      const running = await store.getTimer()
      throw new Error(`A timer is already running${running ? ` on "${running.task_name}"` : ''}. Stop it first.`)
    }
    return reply(describeTimer(timer))
  })

  server.registerTool('stop_timer', {
    title: 'Stop timer',
    description: 'Stop the running timer and save it as a time entry.',
    annotations: ADDS,
  }, async () => {
    const timer = await store.getTimer()
    if (!timer) throw new Error('No timer is running')

    const end = new Date()
    const entry = await store.insertTimeEntry({
      id: timer.entry_id,
      task_id: timer.task_id,
      task_name: timer.task_name,
      start_time: timer.start_time,
      end_time: end.toISOString(),
      duration: end.getTime() - Date.parse(timer.start_time),
      date: calendar.toDay(timer.start_time),
    })
    // Only once it is saved, so nothing is lost if that fails
    await store.clearTimer(timer.entry_id)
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
      ? { start: startOfDay(customRange.start, calendar.inZone), end: endOfDay(customRange.end, calendar.inZone) }
      : getDateRangeForPreset(datePreset ?? null, calendar.inZone)
    const matches = (await store.listTimeEntries()).filter(entry =>
      (!range || isWithinInterval(new Date(entry.start_time), range)) &&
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
      date: daySchema.optional().describe('YYYY-MM-DD; today if left out'),
    },
    annotations: ADDS,
  }, async ({ task_id, minutes, date }) => {
    checkNotInFuture(date)
    const task = await store.getTask(task_id)
    return reply({ saved: summarize(await store.insertTimeEntry({
      id: crypto.randomUUID(),
      task_id: task.id,
      task_name: task.text,
      ...calendar.spanOnDay(date ?? calendar.today(), minutes * 60_000),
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
      date: daySchema.optional(),
    },
    annotations: CHANGES,
  }, async ({ id, task_id, task_name, minutes, date }) => {
    checkNotInFuture(date)
    const entry = await store.getTimeEntry(id)
    const changes: Partial<TimeEntry> = {}
    if (task_id) {
      changes.task_id = task_id
      changes.task_name = (await store.getTask(task_id)).text
    }
    if (task_name) changes.task_name = task_name

    const duration = minutes ? minutes * 60_000 : entry.duration
    if (date && date !== entry.date) {
      Object.assign(changes, calendar.spanOnDay(date, duration))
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
    const insights = computeInsights(await store.listTimeEntries(), filters, calendar.inZone)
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
