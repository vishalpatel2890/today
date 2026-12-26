import type { Task } from '../types'

/** Distance between neighbours after a list has been renumbered */
const SORT_GAP = 1000

export interface SortOrderChange {
  id: string
  sortOrder: number
}

/** List order: by sortOrder, falling back to creation time so ties never jump around */
export const compareTasks = (a: Task, b: Task): number =>
  a.sortOrder - b.sortOrder ||
  a.createdAt.localeCompare(b.createdAt) ||
  a.id.localeCompare(b.id)

/**
 * Work out which sortOrder values to change to move a task within a list.
 *
 * Normally only the moved task changes: it gets the midpoint between its new
 * neighbours. sort_order is an integer column, so when the neighbours are too close
 * for a midpoint the whole list is renumbered. It grows downwards from the highest
 * value, which keeps new tasks (numbered by timestamp) at the end.
 *
 * @param sorted - The list in display order (see compareTasks)
 * @param from - Current index of the task
 * @param to - Index the task should have afterwards
 */
export const computeReorder = (sorted: Task[], from: number, to: number): SortOrderChange[] => {
  if (from === to || !sorted[from] || !sorted[to]) return []

  const reordered = [...sorted]
  const [moved] = reordered.splice(from, 1)
  reordered.splice(to, 0, moved)

  const before = reordered[to - 1]
  const after = reordered[to + 1]

  if (!before) return [{ id: moved.id, sortOrder: after.sortOrder - SORT_GAP }]
  if (!after) return [{ id: moved.id, sortOrder: before.sortOrder + SORT_GAP }]

  const midpoint = Math.floor((before.sortOrder + after.sortOrder) / 2)
  if (midpoint > before.sortOrder && midpoint < after.sortOrder) {
    return [{ id: moved.id, sortOrder: midpoint }]
  }

  const highest = Math.max(...sorted.map(task => task.sortOrder))
  return reordered
    .map((task, index) => ({
      id: task.id,
      sortOrder: highest - (reordered.length - 1 - index) * SORT_GAP,
    }))
    .filter((change, index) => change.sortOrder !== reordered[index].sortOrder)
}
