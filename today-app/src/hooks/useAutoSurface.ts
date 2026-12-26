import { useMemo } from 'react'
import type { Task } from '../types'
import { getTaskView } from '../lib/taskView'
import { useCurrentDay } from './useCurrentDay'

/**
 * Auto-surfacing hook for date-based task filtering
 *
 * Routing logic (category does NOT affect view placement):
 * - Today view: Tasks with today's date OR overdue (past) dates
 * - Tomorrow view: Tasks with tomorrow's date
 * - Deferred view: Tasks with no date, invalid dates, or future dates (beyond tomorrow)
 * - Completed tasks: Excluded from all views
 *
 * Source: notes/tech-spec.md (fix-deferred-routing)
 */
export const useAutoSurface = (tasks: Task[]): {
  todayTasks: Task[]
  tomorrowTasks: Task[]
  deferredTasks: Task[]
} => {
  const currentDay = useCurrentDay()

  // Memoize for performance - only recalculate when tasks or the date change
  // Performance target: < 5ms per tech-spec
  const { todayTasks, tomorrowTasks, deferredTasks } = useMemo(() => {
    if (import.meta.env.DEV) {
      console.log('[Today] useAutoSurface: filtering', tasks.length, 'tasks')
    }

    const today: Task[] = []
    const tomorrow: Task[] = []
    const deferred: Task[] = []

    for (const task of tasks) {
      const view = getTaskView(task)
      if (view === 'today') today.push(task)
      else if (view === 'tomorrow') tomorrow.push(task)
      else if (view === 'deferred') deferred.push(task)
      // AC-4.2.6: Completed tasks do not appear in any view
    }

    if (import.meta.env.DEV) {
      console.log('[Today] useAutoSurface result:', {
        today: today.length,
        tomorrow: tomorrow.length,
        deferred: deferred.length
      })
    }

    return { todayTasks: today, tomorrowTasks: tomorrow, deferredTasks: deferred }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isToday() etc. read the date
  }, [tasks, currentDay])

  return { todayTasks, tomorrowTasks, deferredTasks }
}
