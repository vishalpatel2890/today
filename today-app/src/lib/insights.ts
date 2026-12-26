import { format, startOfWeek, isWithinInterval, parseISO, startOfDay, endOfDay, constructNow, type ContextOptions } from 'date-fns'
import type { TimeEntry, TimeInsights, DatePreset, DateRange } from '../types/timeTracking'
import { getDateRangeForPreset } from './timeFormatters'

/**
 * Filter options for useTimeInsights hook
 * Source: notes/sprint-artifacts/tech-spec-epic-3-insights-filtering.md#Story 3.2
 * Source: notes/sprint-artifacts/tech-spec-epic-3-insights-filtering.md#Story 3.3
 * Source: notes/sprint-artifacts/story-task-filter-enhancements-2.md
 */
export interface InsightFilters {
  /** Date preset filter (today, yesterday, week, month) */
  datePreset?: DatePreset
  /** Custom date range filter - takes precedence when datePreset is null */
  customRange?: DateRange | null
  /** Filter by specific task IDs - Story 1.2 (multi-select) */
  taskIds?: string[] | null
  /** Filter by task category - Story 3.3 */
  category?: string | null
  /** Task category lookup map for category filtering (taskId -> category) */
  taskCategories?: Map<string, string | null>
}

/**
 * Aggregate time entries, after applying the filters.
 * Days are in local time unless `options` has another time zone.
 */
export function computeInsights(
  entries: TimeEntry[],
  filters?: InsightFilters,
  options?: ContextOptions<Date>
): TimeInsights {
  const now = constructNow(options?.in)
  const today = format(now, 'yyyy-MM-dd')
  const weekStart = format(startOfWeek(now, { weekStartsOn: 0 }), 'yyyy-MM-dd')

  // Determine active date range filter
  // Priority: customRange (when datePreset is null) > datePreset
  // Source: notes/sprint-artifacts/tech-spec-epic-3-insights-filtering.md#Story 3.2
  let dateRange: DateRange | null = null

  if (filters?.customRange && !filters.datePreset) {
    // Custom range takes precedence when preset is null
    dateRange = {
      start: startOfDay(filters.customRange.start, options),
      end: endOfDay(filters.customRange.end, options),
    }
  } else if (filters?.datePreset) {
    // Use preset filter
    dateRange = getDateRangeForPreset(filters.datePreset, options)
  }

  // Apply date filter first
  let baseEntries = dateRange
    ? entries.filter((e) => {
        const entryDate = parseISO(e.start_time)
        return isWithinInterval(entryDate, { start: dateRange!.start, end: dateRange!.end })
      })
    : entries

  // Apply task filter (Story 1.2 - multi-select, AC-1.2.3)
  // Uses Set for efficient lookup when filtering by multiple task IDs
  if (filters?.taskIds && filters.taskIds.length > 0) {
    const taskIdSet = new Set(filters.taskIds)
    baseEntries = baseEntries.filter((e) => e.task_id && taskIdSet.has(e.task_id))
  }

  // Apply category filter (Story 3.3 - AC-3.3.5)
  // Uses taskCategories map to lookup category for each entry's task_id
  if (filters?.category && filters?.taskCategories) {
    baseEntries = baseEntries.filter((e) => {
      if (!e.task_id) return false
      const taskCategory = filters.taskCategories!.get(e.task_id)
      return taskCategory === filters.category
    })
  }

  // Determine if a date filter is active
  // When date filter active, summary cards should show totals for the filtered range
  // Source: notes/tech-spec-time-insights-filter-bug.md
  const hasDateFilter = dateRange !== null
  const isAllTime = filters?.datePreset === 'all'

  // Summary calculations - use filtered entries when date filter active
  let totalToday: number
  let totalWeek: number
  let entriesForAvg: TimeEntry[]

  if (hasDateFilter) {
    // Date filter active: all summaries use filtered baseEntries
    // This ensures TOTAL, TODAY, and AVG/DAY reflect the user's selected date range
    const filteredTotal = baseEntries.reduce((sum, e) => sum + e.duration, 0)
    totalToday = filteredTotal
    totalWeek = filteredTotal
    entriesForAvg = baseEntries
  } else if (isAllTime) {
    // All Time filter: TOTAL shows all entries, TODAY shows today's entries
    const todayEntries = baseEntries.filter((e) => e.date === today)
    totalToday = todayEntries.reduce((sum, e) => sum + e.duration, 0)
    totalWeek = baseEntries.reduce((sum, e) => sum + e.duration, 0)
    entriesForAvg = baseEntries
  } else {
    // No date filter: use original today/week logic
    const todayEntries = baseEntries.filter((e) => e.date === today)
    const weekEntries = baseEntries.filter((e) => e.date >= weekStart && e.date <= today)
    totalToday = todayEntries.reduce((sum, e) => sum + e.duration, 0)
    totalWeek = weekEntries.reduce((sum, e) => sum + e.duration, 0)
    entriesForAvg = weekEntries
  }

  // Calculate avgPerDay using appropriate entries based on filter state
  const daysWithEntries = new Set(entriesForAvg.map((e) => e.date))
  const numDays = daysWithEntries.size
  const avgPerDay = numDays > 0 ? Math.floor(totalWeek / numDays) : 0

  // Build byTask: group by task_id, aggregate duration
  // When filter is active or All Time, use all filtered entries; otherwise use today's entries
  const entriesForTaskBreakdown = hasDateFilter || isAllTime
    ? baseEntries
    : baseEntries.filter((e) => e.date === today)
  const taskMap = new Map<string, { taskId: string | null; taskName: string; duration: number }>()
  for (const entry of entriesForTaskBreakdown) {
    // Use task_id as key, but fallback to task_name for null task_id (deleted tasks)
    const key = entry.task_id ?? `deleted:${entry.task_name}`
    const existing = taskMap.get(key)
    if (existing) {
      existing.duration += entry.duration
    } else {
      taskMap.set(key, {
        taskId: entry.task_id,
        taskName: entry.task_name,
        duration: entry.duration,
      })
    }
  }
  // Sort by duration descending
  const byTask = Array.from(taskMap.values()).sort((a, b) => b.duration - a.duration)

  // Build byDate for the week (or filtered range): group by date, aggregate duration
  // Uses entriesForAvg which respects active date filter
  const dateMap = new Map<string, number>()
  for (const entry of entriesForAvg) {
    dateMap.set(entry.date, (dateMap.get(entry.date) ?? 0) + entry.duration)
  }
  // Sort by date ascending
  const byDate = Array.from(dateMap.entries())
    .map(([date, duration]) => ({ date, duration }))
    .sort((a, b) => a.date.localeCompare(b.date))

  // Get recent entries (limited to 20, sorted by start_time descending)
  // Uses baseEntries so filtering applies to recent entries list
  const recentEntries = [...baseEntries]
    .sort((a, b) => b.start_time.localeCompare(a.start_time))
    .slice(0, 20)

  return {
    totalToday,
    totalWeek,
    avgPerDay,
    byTask,
    byDate,
    recentEntries,
  }
}
