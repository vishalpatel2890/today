import { useReducer, useState, useCallback, useRef, useEffect } from 'react'
import { startOfDay } from 'date-fns'
import type { Task, TaskNotes } from '../types'
import { loadState, saveState } from '../utils/storage'
import { supabase, hasActiveSession } from '../lib/supabase'
import { db, type LocalTask } from '../lib/db'
import { migrateFromLocalStorage, localTaskToTask } from '../lib/migration'
import { queueOperation, onSyncEvent } from '../lib/syncQueue'
import type { SortOrderChange } from '../lib/reorder'
import type { TaskRow, CategoryRow } from '../types/database'
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'

/** Editable task fields */
type TaskChanges = Partial<Omit<Task, 'id' | 'createdAt'>>

/**
 * Action types for task state management
 */
type TaskAction =
  | { type: 'PUT_TASK'; task: Task }
  | { type: 'PATCH_TASKS'; patches: { id: string; changes: TaskChanges }[] }
  | { type: 'REMOVE_TASK'; id: string }
  /** Replace all tasks, except that ids in keepLocal stay exactly as they are now */
  | { type: 'LOAD_STATE'; tasks: Task[]; keepLocal?: Set<string> }

const initialState: Task[] = []

const isSameTask = (a: Task, b: Task) => JSON.stringify(a) === JSON.stringify(b)

const taskReducer = (state: Task[], action: TaskAction): Task[] => {
  switch (action.type) {
    case 'PUT_TASK': {
      const existing = state.find(t => t.id === action.task.id)
      if (!existing) return [...state, action.task]
      if (isSameTask(existing, action.task)) return state
      return state.map(t => (t.id === action.task.id ? action.task : t))
    }
    case 'PATCH_TASKS': {
      const changesById = new Map(action.patches.map(p => [p.id, p.changes]))
      return state.map(task =>
        changesById.has(task.id) ? { ...task, ...changesById.get(task.id) } : task
      )
    }
    case 'REMOVE_TASK':
      return state.filter(task => task.id !== action.id)
    case 'LOAD_STATE': {
      const { tasks, keepLocal = new Set() } = action
      const currentById = new Map(state.map(t => [t.id, t]))
      const loaded = tasks
        .filter(t => !keepLocal.has(t.id))
        .map(t => {
          // Reuse unchanged objects so their cards don't re-render on every refetch
          const current = currentById.get(t.id)
          return current && isSameTask(current, t) ? current : t
        })
      return [...loaded, ...state.filter(t => keepLocal.has(t.id))]
    }
  }
}

/**
 * Convert Supabase row to local Task type
 */
const rowToTask = (row: TaskRow): Task => ({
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
const changesToColumns = (changes: TaskChanges) =>
  Object.fromEntries(
    Object.entries(changes).map(([field, value]) => [
      COLUMN_BY_FIELD[field as keyof TaskChanges],
      value,
    ])
  )

/** Column values for a complete task */
const taskToColumns = ({ id, createdAt, ...fields }: Task) => ({
  id,
  created_at: createdAt,
  ...changesToColumns(fields),
})

/**
 * Convert Task to LocalTask for IndexedDB storage
 */
const taskToLocalTask = (
  task: Task,
  userId: string,
  syncStatus: LocalTask['_syncStatus']
): LocalTask => {
  const now = new Date().toISOString()
  return {
    id: task.id,
    user_id: userId,
    text: task.text,
    created_at: task.createdAt,
    deferred_to: task.deferredTo,
    category: task.category,
    completed_at: task.completedAt,
    updated_at: now,
    notes: task.notes,
    sort_order: task.sortOrder,
    _syncStatus: syncStatus,
    _localUpdatedAt: now,
  }
}

/** Run an IndexedDB write; the app keeps working from memory if storage is unavailable */
const tryLocalWrite = async (write: () => Promise<unknown>): Promise<void> => {
  try {
    await write()
  } catch (error) {
    console.error('[Today] IndexedDB: write failed', error)
  }
}

/**
 * Load all tasks from IndexedDB
 */
const loadTasksFromIndexedDB = async (userId: string): Promise<Task[]> => {
  try {
    // For anonymous users, get all tasks (including those with empty user_id)
    const localTasks = userId
      ? await db.tasks.where('user_id').equals(userId).toArray()
      : await db.tasks.toArray()
    return localTasks.map(localTaskToTask)
  } catch (error) {
    console.error('[Today] IndexedDB: failed to load tasks', error)
    return []
  }
}

/**
 * Tasks created before any user existed (first launch while offline) have no owner.
 * Hand them to the user who signed in, and queue them so they reach the server.
 */
const adoptUnownedTasks = async (userId: string): Promise<void> => {
  await tryLocalWrite(async () => {
    const unowned = await db.tasks.where('user_id').equals('').toArray()
    for (const row of unowned) {
      await queueOperation('INSERT', 'tasks', row.id, taskToColumns(localTaskToTask(row)))
      await db.tasks.update(row.id, { user_id: userId, _syncStatus: 'pending' })
    }
  })
}

/** Tasks with changes that haven't reached the server yet */
const getQueuedTaskIds = async (): Promise<Set<string>> => {
  const items = await db.syncQueue.filter(item => item.table === 'tasks').toArray()
  return new Set(items.map(item => item.entityId))
}

/** Fetch every task. The API caps the rows per response, so this reads page by page. */
const fetchAllTasks = async (userId: string): Promise<Task[]> => {
  const PAGE_SIZE = 1000
  const rows: TaskRow[] = []

  while (true) {
    const { data, error, count } = await supabase
      .from('tasks')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(rows.length, rows.length + PAGE_SIZE - 1)

    if (error) throw error
    rows.push(...(data ?? []))
    if (!data?.length || rows.length >= (count ?? 0)) return rows.map(rowToTask)
  }
}

const REFETCH_INTERVAL_MS = 5000
const BACKUP_DELAY_MS = 500

/**
 * Custom hook for managing task state with IndexedDB storage,
 * Supabase sync, and localStorage backup.
 *
 * Every change takes the same path: update the UI, write to IndexedDB, then add to
 * the sync queue (useSyncQueue sends it). Nothing the user does waits on the network.
 */
export const useTasks = (userId: string | null) => {
  const [tasks, dispatch] = useReducer(taskReducer, initialState)
  const [categories, setCategories] = useState<string[]>([])
  const [newTaskIds, setNewTaskIds] = useState<Set<string>>(new Set())
  const [storageError, setStorageError] = useState<Error | null>(null)
  const [isHydrated, setIsHydrated] = useState(false)

  // Latest values for callbacks, which stay referentially stable for memoized cards
  const tasksRef = useRef(tasks)
  const categoriesRef = useRef(categories)
  useEffect(() => {
    tasksRef.current = tasks
    categoriesRef.current = categories
  }, [tasks, categories])

  // When each task was last changed on this device. Remote data requested before that
  // moment is out of date for the task and must not overwrite it.
  const lastLocalChangeRef = useRef<Map<string, number>>(new Map())
  const unsavedCountRef = useRef<Map<string, number>>(new Map())

  /**
   * Persist a local change and queue it for sync, marking the tasks as
   * locally modified until the queue has taken over that role.
   */
  const persistChange = useCallback(async (ids: string[], write: () => Promise<void>) => {
    const unsaved = unsavedCountRef.current
    for (const id of ids) {
      lastLocalChangeRef.current.set(id, Date.now())
      unsaved.set(id, (unsaved.get(id) ?? 0) + 1)
    }
    try {
      await write()
    } finally {
      for (const id of ids) {
        const count = (unsaved.get(id) ?? 1) - 1
        if (count > 0) unsaved.set(id, count)
        else unsaved.delete(id)
      }
    }
  }, [])

  const fetchFromSupabase = useCallback(async (uid: string, isCancelled: () => boolean) => {
    try {
      // Without a session the server answers with zero rows rather than an error
      if (!(await hasActiveSession(uid))) return

      const startedAt = Date.now()
      const queuedAtStart = await getQueuedTaskIds()

      const [remoteTasks, categoriesResult] = await Promise.all([
        fetchAllTasks(uid),
        supabase.from('categories').select('*').eq('user_id', uid).order('created_at', { ascending: true }),
      ])
      if (categoriesResult.error) throw categoriesResult.error

      const queueItems = await db.syncQueue.toArray()
      if (isCancelled()) return

      const keepLocal = new Set([...queuedAtStart, ...unsavedCountRef.current.keys()])
      const remoteCategories = (categoriesResult.data ?? []).map((c: CategoryRow) => c.name)
      for (const item of queueItems) {
        if (item.table === 'tasks') keepLocal.add(item.entityId)
        if (item.table === 'categories' && item.operation === 'INSERT') {
          const { name } = JSON.parse(item.payload) as { name: string }
          if (!remoteCategories.includes(name)) remoteCategories.push(name)
        }
      }
      for (const [id, changedAt] of lastLocalChangeRef.current) {
        if (changedAt >= startedAt) keepLocal.add(id)
      }

      dispatch({ type: 'LOAD_STATE', tasks: remoteTasks, keepLocal })
      setCategories(remoteCategories)

      // Mirror the server in IndexedDB, including removals made on other devices
      await tryLocalWrite(() =>
        db.transaction('rw', db.tasks, async () => {
          const remoteIds = new Set(remoteTasks.map(t => t.id))
          await db.tasks
            .where('user_id')
            .equals(uid)
            .filter(t => t._syncStatus === 'synced' && !remoteIds.has(t.id) && !keepLocal.has(t.id))
            .delete()
          await db.tasks.bulkPut(
            remoteTasks.filter(t => !keepLocal.has(t.id)).map(t => taskToLocalTask(t, uid, 'synced'))
          )
        })
      )
    } catch (err) {
      console.error('[Today] Supabase fetch error:', err)
    }
  }, [])

  // Initial data load: show local data first, then refresh from the server
  useEffect(() => {
    let cancelled = false

    const initData = async () => {
      const startedAt = Date.now()
      const effectiveUserId = userId || ''

      await migrateFromLocalStorage(effectiveUserId)
      if (userId) await adoptUnownedTasks(userId)

      const idbTasks = await loadTasksFromIndexedDB(effectiveUserId)
      if (cancelled) return

      // localStorage holds the categories, and is the fallback if IndexedDB is empty
      const backup = loadState()
      const localTasks = idbTasks.length > 0 ? idbTasks : backup?.tasks ?? []
      if (localTasks.length > 0) {
        const keepLocal = new Set<string>()
        for (const [id, changedAt] of lastLocalChangeRef.current) {
          if (changedAt >= startedAt) keepLocal.add(id)
        }
        dispatch({ type: 'LOAD_STATE', tasks: localTasks, keepLocal })
      }
      if (backup) {
        setCategories(prev => (prev.length > 0 ? prev : backup.categories))
      }
      setIsHydrated(true)

      if (userId) await fetchFromSupabase(userId, () => cancelled)
    }

    initData()
    return () => {
      cancelled = true
    }
  }, [userId, fetchFromSupabase])

  // Refetch when the app is reopened, refocused or reconnected, and when the
  // sync queue found a newer version on the server
  useEffect(() => {
    if (!userId) return

    let cancelled = false
    let lastFetchTime = 0

    const refetch = () => {
      const now = Date.now()
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      if (now - lastFetchTime < REFETCH_INTERVAL_MS) return
      lastFetchTime = now
      fetchFromSupabase(userId, () => cancelled)
    }

    const unsubscribe = onSyncEvent(event => {
      if (event === 'conflict') fetchFromSupabase(userId, () => cancelled)
    })
    document.addEventListener('visibilitychange', refetch)
    window.addEventListener('focus', refetch)
    window.addEventListener('online', refetch)

    return () => {
      cancelled = true
      unsubscribe()
      document.removeEventListener('visibilitychange', refetch)
      window.removeEventListener('focus', refetch)
      window.removeEventListener('online', refetch)
    }
  }, [userId, fetchFromSupabase])

  // Real-time subscription for cross-device sync
  useEffect(() => {
    if (!userId) return

    // Echoes of our own earlier edits must not undo a newer edit that is still on its way
    const hasLocalChanges = async (id: string) =>
      unsavedCountRef.current.has(id) || (await getQueuedTaskIds()).has(id)

    const channel = supabase
      .channel('tasks-changes')
      .on<TaskRow>(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'tasks',
          filter: `user_id=eq.${userId}`,
        },
        async (payload: RealtimePostgresChangesPayload<TaskRow>) => {
          const receivedAt = Date.now()
          const id = (payload.eventType === 'DELETE' ? payload.old : payload.new).id
          if (!id || (await hasLocalChanges(id))) return
          if ((lastLocalChangeRef.current.get(id) ?? 0) >= receivedAt) return

          if (payload.eventType === 'DELETE') {
            dispatch({ type: 'REMOVE_TASK', id })
            await tryLocalWrite(() => db.tasks.delete(id))
          } else {
            const task = rowToTask(payload.new as TaskRow)
            dispatch({ type: 'PUT_TASK', task })
            await tryLocalWrite(() => db.tasks.put(taskToLocalTask(task, userId, 'synced')))
          }
        }
      )
      .on<CategoryRow>(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'categories',
          filter: `user_id=eq.${userId}`,
        },
        (payload: RealtimePostgresChangesPayload<CategoryRow>) => {
          if (payload.eventType === 'INSERT') {
            const { name } = payload.new
            setCategories(prev => (prev.includes(name) ? prev : [...prev, name]))
          } else if (payload.eventType === 'DELETE') {
            const { name } = payload.old
            if (name) setCategories(prev => prev.filter(c => c !== name))
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [userId])

  // Back up to localStorage. Serializing every task is slow and blocks the UI, so bursts
  // of changes are combined; IndexedDB already has each change by then.
  useEffect(() => {
    if (!isHydrated) return

    const save = () => {
      const result = saveState({ tasks, categories })
      setStorageError(result.success ? null : result.error ?? null)
    }
    const timer = setTimeout(save, BACKUP_DELAY_MS)
    window.addEventListener('pagehide', save)

    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [tasks, categories, isHydrated])

  /** Add a task, or put a deleted one back */
  const insertTask = useCallback((task: Task) => {
    dispatch({ type: 'PUT_TASK', task })

    return persistChange([task.id], async () => {
      await tryLocalWrite(() =>
        db.tasks.put(taskToLocalTask(task, userId || '', userId ? 'pending' : 'synced'))
      )
      if (userId) await queueOperation('INSERT', 'tasks', task.id, taskToColumns(task))
    })
  }, [userId, persistChange])

  const patchTasks = useCallback((patches: { id: string; changes: TaskChanges }[]) => {
    dispatch({ type: 'PATCH_TASKS', patches })

    return persistChange(patches.map(p => p.id), async () => {
      for (const { id, changes } of patches) {
        const columns = changesToColumns(changes)
        // Only the changed fields, so quick successive edits can't overwrite each other
        await tryLocalWrite(() =>
          db.tasks.update(id, {
            ...columns,
            _syncStatus: userId ? 'pending' : 'synced',
            _localUpdatedAt: new Date().toISOString(),
          })
        )
        if (userId) await queueOperation('UPDATE', 'tasks', id, columns)
      }
    })
  }, [userId, persistChange])

  const addTask = useCallback((text: string) => {
    const id = crypto.randomUUID()

    setNewTaskIds(prev => new Set(prev).add(id))
    setTimeout(() => {
      setNewTaskIds(prev => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }, 250)

    // Timestamp-based, but always after existing tasks (a reorder can go past "now")
    const highest = tasksRef.current.reduce((max, t) => Math.max(max, t.sortOrder), 0)
    return insertTask({
      id,
      text: text.trim(),
      createdAt: new Date().toISOString(),
      deferredTo: startOfDay(new Date()).toISOString(),
      category: null,
      completedAt: null,
      notes: null,
      sortOrder: Math.max(Date.now(), highest + 1),
    })
  }, [insertTask])

  const completeTask = useCallback(
    (id: string) => patchTasks([{ id, changes: { completedAt: new Date().toISOString() } }]),
    [patchTasks]
  )

  /** Bring a completed task back into Today */
  const uncompleteTask = useCallback(
    (id: string) =>
      patchTasks([{
        id,
        changes: { completedAt: null, deferredTo: startOfDay(new Date()).toISOString() },
      }]),
    [patchTasks]
  )

  /** Take back a completion: the task returns to where it was */
  const undoCompleteTask = useCallback(
    (id: string) => patchTasks([{ id, changes: { completedAt: null } }]),
    [patchTasks]
  )

  const deleteTask = useCallback((id: string) => {
    dispatch({ type: 'REMOVE_TASK', id })

    return persistChange([id], async () => {
      await tryLocalWrite(() => db.tasks.delete(id))
      if (userId) await queueOperation('DELETE', 'tasks', id, {})
    })
  }, [userId, persistChange])

  const updateTask = useCallback(
    (id: string, text: string, deferredTo: string | null, category: string | null) =>
      patchTasks([{ id, changes: { text: text.trim(), deferredTo, category } }]),
    [patchTasks]
  )

  const updateNotes = useCallback(
    (id: string, notes: TaskNotes | null) => patchTasks([{ id, changes: { notes } }]),
    [patchTasks]
  )

  /** Apply new positions, as calculated by computeReorder */
  const reorderTasks = useCallback(
    (changes: SortOrderChange[]) =>
      patchTasks(changes.map(({ id, sortOrder }) => ({ id, changes: { sortOrder } }))),
    [patchTasks]
  )

  const addCategory = useCallback(async (name: string) => {
    const trimmedName = name.trim()
    if (!trimmedName) return

    // Check for duplicate
    const isDuplicate = categoriesRef.current.some(
      cat => cat.toLowerCase() === trimmedName.toLowerCase()
    )
    if (isDuplicate) return

    setCategories(prev => [...prev, trimmedName])

    if (userId) {
      const id = crypto.randomUUID()
      await queueOperation('INSERT', 'categories', id, { id, user_id: userId, name: trimmedName })
    }
  }, [userId])

  return {
    tasks,
    categories,
    addTask,
    insertTask,
    completeTask,
    uncompleteTask,
    undoCompleteTask,
    deleteTask,
    updateTask,
    updateNotes,
    reorderTasks,
    addCategory,
    newTaskIds,
    storageError,
    isHydrated,
  }
}
