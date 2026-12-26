import type { PostgrestError } from '@supabase/supabase-js'
import { compareTasks } from '../src/lib/reorder'
import { changesToColumns, rowToTask, taskToColumns, type TaskChanges } from '../src/lib/taskRows'
import type { Task } from '../src/types'
import type { TimeEntry } from '../src/types/timeTracking'
import { requireUser, type TodayClient } from './account'

const PAGE_SIZE = 1000
const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'

const check = (action: string, error: PostgrestError | null): void => {
  if (error) throw new Error(`Could not ${action}: ${error.message}`)
}

/** The API caps the rows per response, so lists are read page by page */
const readAll = async <Row>(
  action: string,
  readPage: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: PostgrestError | null; count: number | null }>
): Promise<Row[]> => {
  const rows: Row[] = []
  while (true) {
    const { data, error, count } = await readPage(rows.length, rows.length + PAGE_SIZE - 1)
    check(action, error)
    rows.push(...(data ?? []))
    if (!data?.length || rows.length >= (count ?? 0)) return rows
  }
}

/** Reads and writes of the signed-in user's data, in the same shape the app uses */
export const createStore = (supabase: TodayClient) => {
  const userId = async () => (await requireUser(supabase)).id

  const listTasks = async (): Promise<Task[]> => {
    const uid = await userId()
    const rows = await readAll('load tasks', (from, to) =>
      supabase
        .from('tasks')
        .select('*', { count: 'exact' })
        .eq('user_id', uid)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    )
    return rows.map(rowToTask).sort(compareTasks)
  }

  const getTask = async (id: string): Promise<Task> => {
    const { data, error } = await supabase
      .from('tasks').select('*').eq('id', id).eq('user_id', await userId()).maybeSingle()
    check('load the task', error)
    if (!data) throw new Error(`There is no task with id ${id}`)
    return rowToTask(data)
  }

  const insertTask = async (task: Omit<Task, 'sortOrder'>): Promise<Task> => {
    const uid = await userId()
    const { data: last, error: lastError } = await supabase
      .from('tasks').select('sort_order').eq('user_id', uid)
      .order('sort_order', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    check('add the task', lastError)

    // Same rule as the app: by timestamp, but always after existing tasks
    const sortOrder = Math.max(Date.now(), (last?.sort_order ?? 0) + 1)
    const { data, error } = await supabase
      .from('tasks').insert({ ...taskToColumns({ ...task, sortOrder }), text: task.text, user_id: uid })
      .select().single()
    check('add the task', error)
    return rowToTask(data!)
  }

  const updateTask = async (id: string, changes: TaskChanges): Promise<Task> => {
    const { data, error } = await supabase
      .from('tasks')
      // updated_at is what the app compares when it syncs edits made offline
      .update({ ...changesToColumns(changes), updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', await userId())
      .select().maybeSingle()
    check('update the task', error)
    if (!data) throw new Error(`There is no task with id ${id}`)
    return rowToTask(data)
  }

  const deleteTask = async (id: string): Promise<Task> => {
    const { data, error } = await supabase
      .from('tasks').delete().eq('id', id).eq('user_id', await userId()).select().maybeSingle()
    check('delete the task', error)
    if (!data) throw new Error(`There is no task with id ${id}`)
    return rowToTask(data)
  }

  const listCategories = async (): Promise<string[]> => {
    const { data, error } = await supabase
      .from('categories').select('name').eq('user_id', await userId())
      .order('created_at', { ascending: true })
    check('load categories', error)
    return (data ?? []).map(c => c.name)
  }

  /** Create a category unless it exists (ignoring case). Returns the name it is stored under. */
  const ensureCategory = async (input: string): Promise<{ name: string; created: boolean }> => {
    const name = input.trim()
    if (!name) throw new Error('The category name is empty')
    const existing = (await listCategories()).find(c => c.toLowerCase() === name.toLowerCase())
    if (existing) return { name: existing, created: false }

    const { error } = await supabase.from('categories').insert({ user_id: await userId(), name })
    if (error?.code === UNIQUE_VIOLATION) return { name, created: false }
    check('add the category', error)
    return { name, created: true }
  }

  const listTimeEntries = async (): Promise<TimeEntry[]> => {
    const uid = await userId()
    return readAll<TimeEntry>('load time entries', (from, to) =>
      supabase
        .from('time_entries')
        .select('*', { count: 'exact' })
        .eq('user_id', uid)
        .order('start_time', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    )
  }

  const getTimeEntry = async (id: string): Promise<TimeEntry> => {
    const { data, error } = await supabase
      .from('time_entries').select('*').eq('id', id).eq('user_id', await userId()).maybeSingle()
    check('load the time entry', error)
    if (!data) throw new Error(`There is no time entry with id ${id}`)
    return data
  }

  /** Adding an entry id that is already saved does nothing, so a failed attempt can be repeated */
  const insertTimeEntry = async (
    entry: Omit<TimeEntry, 'user_id' | 'created_at' | 'updated_at'>
  ): Promise<TimeEntry> => {
    const now = new Date().toISOString()
    const row: TimeEntry = { ...entry, user_id: await userId(), created_at: now, updated_at: now }
    const insert = (values: TimeEntry) => supabase.from('time_entries').insert(values)

    let { error } = await insert(row)
    if (error?.code === FOREIGN_KEY_VIOLATION) {
      // The task was deleted meanwhile; the entry keeps its name
      row.task_id = null
      error = (await insert(row)).error
    }
    if (error?.code === UNIQUE_VIOLATION) return getTimeEntry(entry.id)
    check('save the time entry', error)
    return row
  }

  const updateTimeEntry = async (id: string, changes: Partial<TimeEntry>): Promise<TimeEntry> => {
    const { data, error } = await supabase
      .from('time_entries')
      .update({ ...changes, updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', await userId())
      .select().maybeSingle()
    check('update the time entry', error)
    if (!data) throw new Error(`There is no time entry with id ${id}`)
    return data
  }

  const deleteTimeEntry = async (id: string): Promise<TimeEntry> => {
    const { data, error } = await supabase
      .from('time_entries').delete().eq('id', id).eq('user_id', await userId()).select().maybeSingle()
    check('delete the time entry', error)
    if (!data) throw new Error(`There is no time entry with id ${id}`)
    return data
  }

  return {
    userId, listTasks, getTask, insertTask, updateTask, deleteTask, listCategories, ensureCategory,
    listTimeEntries, getTimeEntry, insertTimeEntry, updateTimeEntry, deleteTimeEntry,
  }
}

export type Store = ReturnType<typeof createStore>
