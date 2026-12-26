import { isToday, isTomorrow, isPast, startOfDay, parseISO, isValid, type ContextOptions } from 'date-fns'
import type { Task } from '../types'

export type TaskView = 'today' | 'tomorrow' | 'deferred' | 'completed'

/**
 * Where a task is shown. Routing is based on date only; category does not affect it.
 * Days are in local time unless `options` has another time zone.
 */
export const getTaskView = (task: Task, options?: ContextOptions<Date>): TaskView => {
  if (task.completedAt) return 'completed'
  if (!task.deferredTo) return 'deferred'

  const date = parseISO(task.deferredTo, options)
  if (!isValid(date)) return 'deferred'
  // Overdue tasks surface in Today for attention
  if (isToday(date, options) || isPast(startOfDay(date, options))) return 'today'
  return isTomorrow(date, options) ? 'tomorrow' : 'deferred'
}
