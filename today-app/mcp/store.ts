import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js'
import { compareTasks } from '../src/lib/reorder'
import { changesToColumns, rowToTask, taskToColumns, type TaskChanges } from '../src/lib/taskRows'
import type { Task, TaskNotes } from '../src/types'
import type { TimeEntry } from '../src/types/timeTracking'
import type { Database } from '../src/types/database'

export type TodayClient = SupabaseClient<Database>
export type Timer = Database['public']['Tables']['active_timers']['Row']
export type TaskContext = Pick<Database['public']['Tables']['task_context']['Row'], 'source' | 'markdown' | 'updated_at'>

const PAGE_SIZE = 1000
const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'
const UNKNOWN_TABLE = 'PGRST205'
const UNKNOWN_FUNCTION = 'PGRST202'
const MAX_SOURCE_LENGTH = 80
const MAX_ATTEMPTS = 3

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
export const createStore = (supabase: TodayClient, userId: string) => {
  const listTasks = async (): Promise<Task[]> => {
    const rows = await readAll('load tasks', (from, to) =>
      supabase
        .from('tasks')
        .select('*', { count: 'exact' })
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    )
    return rows.map(rowToTask).sort(compareTasks)
  }

  const getTask = async (id: string): Promise<Task> => {
    const { data, error } = await supabase
      .from('tasks').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
    check('load the task', error)
    if (!data) throw new Error(`There is no task with id ${id}`)
    return rowToTask(data)
  }

  const insertTask = async (task: Omit<Task, 'sortOrder'>): Promise<Task> => {
    const { data: last, error: lastError } = await supabase
      .from('tasks').select('sort_order').eq('user_id', userId)
      .order('sort_order', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    check('add the task', lastError)

    // Same rule as the app: by timestamp, but always after existing tasks
    const sortOrder = Math.max(Date.now(), (last?.sort_order ?? 0) + 1)
    const { data, error } = await supabase
      .from('tasks').insert({ ...taskToColumns({ ...task, sortOrder }), text: task.text, user_id: userId })
      .select().single()
    check('add the task', error)
    return rowToTask(data!)
  }

  const updateTask = async (id: string, changes: TaskChanges): Promise<Task> => {
    const { data, error } = await supabase
      .from('tasks')
      // updated_at is what the app compares when it syncs edits made offline
      .update({ ...changesToColumns(changes), updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', userId)
      .select().maybeSingle()
    check('update the task', error)
    if (!data) throw new Error(`There is no task with id ${id}`)
    return rowToTask(data)
  }

  /**
   * Change the notes of a task, based on their latest version. The app saves notes as a whole
   * while the user types, so if they changed in between, this starts over instead of undoing that.
   */
  const updateNotes = async (id: string, change: (notes: TaskNotes | null) => TaskNotes | null): Promise<Task> => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const { data: current, error: loadError } = await supabase
        .from('tasks').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
      check('load the task', loadError)
      if (!current) throw new Error(`There is no task with id ${id}`)

      // The database sets updated_at on every update
      const { data, error } = await supabase
        .from('tasks').update(changesToColumns({ notes: change(rowToTask(current).notes) }))
        .eq('id', id).eq('user_id', userId).eq('updated_at', current.updated_at)
        .select().maybeSingle()
      check('update the notes', error)
      if (data) return rowToTask(data)
    }
    throw new Error('The task keeps changing, try again')
  }

  const listContext = async (taskId: string): Promise<TaskContext[]> => {
    const { data, error } = await supabase
      .from('task_context').select('source, markdown, updated_at').eq('task_id', taskId).eq('user_id', userId)
      .order('updated_at', { ascending: false })
    check('load the context', error)
    return data ?? []
  }

  /** Replace what the connected app wrote about a task */
  const setContext = async (taskId: string, markdown: string): Promise<TaskContext> => {
    await getTask(taskId)
    const { data: clientName, error: nameError } = await supabase.rpc('mcp_client_name')
    if (nameError?.code === UNKNOWN_FUNCTION) {
      throw new Error('Context is not set up yet: the mcp_client_name migration in today-app/supabase has to be run')
    }
    check('identify the connected app', nameError)

    const source = clientName?.trim().slice(0, MAX_SOURCE_LENGTH).trim() || 'AI assistant'
    const { data, error } = await supabase
      .from('task_context')
      .upsert({ task_id: taskId, user_id: userId, source, markdown }, { onConflict: 'task_id,source' })
      .select('source, markdown, updated_at').single()
    check('save the context', error)
    return data!
  }

  const deleteTask = async (id: string): Promise<Task> => {
    const { data, error } = await supabase
      .from('tasks').delete().eq('id', id).eq('user_id', userId).select().maybeSingle()
    check('delete the task', error)
    if (!data) throw new Error(`There is no task with id ${id}`)
    return rowToTask(data)
  }

  const listCategories = async (): Promise<string[]> => {
    const { data, error } = await supabase
      .from('categories').select('name').eq('user_id', userId)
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

    const { error } = await supabase.from('categories').insert({ user_id: userId, name })
    if (error?.code === UNIQUE_VIOLATION) return { name, created: false }
    check('add the category', error)
    return { name, created: true }
  }

  const listTimeEntries = async (): Promise<TimeEntry[]> => {
    return readAll<TimeEntry>('load time entries', (from, to) =>
      supabase
        .from('time_entries')
        .select('*', { count: 'exact' })
        .eq('user_id', userId)
        .order('start_time', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    )
  }

  const getTimeEntry = async (id: string): Promise<TimeEntry> => {
    const { data, error } = await supabase
      .from('time_entries').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
    check('load the time entry', error)
    if (!data) throw new Error(`There is no time entry with id ${id}`)
    return data
  }

  /** Adding an entry id that is already saved does nothing, so a failed attempt can be repeated */
  const insertTimeEntry = async (
    entry: Omit<TimeEntry, 'user_id' | 'created_at' | 'updated_at'>
  ): Promise<TimeEntry> => {
    const now = new Date().toISOString()
    const row: TimeEntry = { ...entry, user_id: userId, created_at: now, updated_at: now }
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
      .eq('id', id).eq('user_id', userId)
      .select().maybeSingle()
    check('update the time entry', error)
    if (!data) throw new Error(`There is no time entry with id ${id}`)
    return data
  }

  const deleteTimeEntry = async (id: string): Promise<TimeEntry> => {
    const { data, error } = await supabase
      .from('time_entries').delete().eq('id', id).eq('user_id', userId).select().maybeSingle()
    check('delete the time entry', error)
    if (!data) throw new Error(`There is no time entry with id ${id}`)
    return data
  }

  const checkTimer = (action: string, error: PostgrestError | null): void => {
    if (error?.code === UNKNOWN_TABLE) {
      throw new Error('The timer is not set up yet: the active_timers migration in today-app/supabase has to be run')
    }
    check(action, error)
  }

  const getTimer = async (): Promise<Timer | null> => {
    const { data, error } = await supabase
      .from('active_timers').select('*').eq('user_id', userId).maybeSingle()
    checkTimer('load the timer', error)
    return data
  }

  /** Returns null if a timer is already running */
  const startTimer = async (timer: Omit<Timer, 'user_id'>): Promise<Timer | null> => {
    const row = { ...timer, user_id: userId }
    const { error } = await supabase.from('active_timers').insert(row)
    if (error?.code === UNIQUE_VIOLATION) return null
    checkTimer('start the timer', error)
    return row
  }

  /** Only this timer, not one that was started after it */
  const clearTimer = async (entryId: string): Promise<void> => {
    const { error } = await supabase
      .from('active_timers').delete().eq('user_id', userId).eq('entry_id', entryId)
    checkTimer('clear the timer', error)
  }

  return {
    listTasks, getTask, insertTask, updateTask, updateNotes, deleteTask, listCategories, ensureCategory,
    listContext, setContext,
    listTimeEntries, getTimeEntry, insertTimeEntry, updateTimeEntry, deleteTimeEntry,
    getTimer, startTimer, clearTimer,
  }
}

export type Store = ReturnType<typeof createStore>
