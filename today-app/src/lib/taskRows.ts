import type { Task } from '../types'
import type { TaskRow } from '../types/database'

/** Editable task fields */
export type TaskChanges = Partial<Omit<Task, 'id' | 'createdAt'>>

/**
 * Convert Supabase row to local Task type
 */
export const rowToTask = (row: TaskRow): Task => ({
  id: row.id,
  text: row.text,
  createdAt: row.created_at,
  deferredTo: row.deferred_to,
  category: row.category,
  completedAt: row.completed_at,
  notes: row.notes,
  sortOrder: row.sort_order ?? Date.parse(row.created_at),
})

const COLUMN_BY_FIELD = {
  text: 'text',
  deferredTo: 'deferred_to',
  category: 'category',
  completedAt: 'completed_at',
  notes: 'notes',
  sortOrder: 'sort_order',
} as const satisfies Record<keyof TaskChanges, keyof TaskRow>

/** Column values for a set of changed fields */
export const changesToColumns = (changes: TaskChanges) =>
  Object.fromEntries(
    Object.entries(changes).map(([field, value]) => [
      COLUMN_BY_FIELD[field as keyof TaskChanges],
      value,
    ])
  )

/** Column values for a complete task */
export const taskToColumns = ({ id, createdAt, ...fields }: Task) => ({
  id,
  created_at: createdAt,
  ...changesToColumns(fields),
})
