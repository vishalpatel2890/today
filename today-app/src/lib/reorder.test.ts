import { describe, it, expect } from 'vitest'
import { compareTasks, computeReorder } from './reorder'
import type { Task } from '../types'

const makeTasks = (...sortOrders: number[]): Task[] =>
  sortOrders.map((sortOrder, i) => ({
    id: `task-${i}`,
    text: `Task ${i}`,
    createdAt: `2026-01-20T10:00:0${i}.000Z`,
    deferredTo: null,
    category: null,
    completedAt: null,
    notes: null,
    sortOrder,
  }))

/** The ids in display order once the changes are applied */
const orderAfter = (tasks: Task[], from: number, to: number) => {
  const changes = new Map(computeReorder(tasks, from, to).map(c => [c.id, c.sortOrder]))
  return tasks
    .map(t => ({ ...t, sortOrder: changes.get(t.id) ?? t.sortOrder }))
    .sort(compareTasks)
    .map(t => t.id)
}

const move = (tasks: Task[], from: number, to: number) => {
  const ids = tasks.map(t => t.id)
  ids.splice(to, 0, ...ids.splice(from, 1))
  return ids
}

describe('computeReorder', () => {
  it.each([
    ['evenly spaced', [1000, 2000, 3000, 4000]],
    ['adjacent integers', [1, 2, 3, 4]],
    ['identical values', [5, 5, 5, 5]],
    ['a mix of gaps', [1, 2, 5000, 5001]],
  ])('puts every task exactly where it was dropped with %s', (_, sortOrders) => {
    const tasks = makeTasks(...sortOrders)
    for (let from = 0; from < tasks.length; from++) {
      for (let to = 0; to < tasks.length; to++) {
        expect(orderAfter(tasks, from, to)).toEqual(move(tasks, from, to))
      }
    }
  })

  it('changes only the moved task when there is room', () => {
    expect(computeReorder(makeTasks(1000, 2000, 3000), 2, 1)).toEqual([
      { id: 'task-2', sortOrder: 1500 },
    ])
  })

  it('does nothing when the task stays in place', () => {
    expect(computeReorder(makeTasks(1000, 2000), 1, 1)).toEqual([])
  })

  it('uses integers and stays below new timestamp-based tasks when renumbering', () => {
    const changes = computeReorder(makeTasks(7, 8, 9), 0, 1)
    expect(changes.every(c => Number.isInteger(c.sortOrder) && c.sortOrder <= 9)).toBe(true)
  })
})
