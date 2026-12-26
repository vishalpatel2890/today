import { db, type SyncQueueItem, type SyncTable, type LocalTask } from './db'
import { supabase, hasActiveSession } from './supabase'
import { updateSyncStatus as updateTimeEntrySyncStatus } from './timeTrackingDb'

/**
 * Sync operation type matching the SyncQueueItem interface
 */
export type SyncOperation = SyncQueueItem
export type { SyncTable }

/**
 * Result of processing the sync queue
 */
export interface SyncResult {
  processed: number
  failed: number
  remaining: number
  conflicts: number
  /** Changes are still queued and another attempt is scheduled */
  willRetry: boolean
}

/**
 * - 'queued': an operation was added and is ready to be sent
 * - 'conflict': a newer server version replaced local data
 * - 'dropped': the server kept rejecting an operation, so it was given up on
 */
export type SyncEvent = 'queued' | 'conflict' | 'dropped'
const syncListeners = new Set<(event: SyncEvent) => void>()

export function onSyncEvent(listener: (event: SyncEvent) => void): () => void {
  syncListeners.add(listener)
  return () => {
    syncListeners.delete(listener)
  }
}

function emitSyncEvent(event: SyncEvent): void {
  syncListeners.forEach(listener => listener(event))
}

/**
 * Callback for conflict notifications
 * AC-7.4.5: Notify user when server wins conflict resolution
 */
type ConflictCallback = (message: string) => void
let onConflictCallback: ConflictCallback | null = null

/**
 * Set the callback for conflict notifications
 * Called from useSyncQueue to connect to toast system
 */
export function setConflictCallback(callback: ConflictCallback | null): void {
  onConflictCallback = callback
}

/**
 * Retry configuration for failed sync operations
 */
const MAX_RETRIES = 3 // For operations the server rejects; connection problems retry forever
const RETRY_DELAYS = [1000, 5000, 15000, 60000] // ms - exponential backoff

/**
 * How long an UPDATE must have waited before it is checked against the server version.
 * Fresh edits are by definition the latest write; checking them would cost an extra
 * request and could revert them when the device clock runs behind the server's.
 */
const CONFLICT_CHECK_AGE_MS = 30_000

const UNIQUE_VIOLATION = '23505'
const FOREIGN_KEY_VIOLATION = '23503'

let lastQueuedAt = 0

/** Strictly increasing timestamp, so operations on one entity always replay in order */
function nextQueueTimestamp(): string {
  lastQueuedAt = Math.max(Date.now(), lastQueuedAt + 1)
  return new Date(lastQueuedAt).toISOString()
}

class SyncOperationError extends Error {
  /** True when the request never got a real answer, so the same request may work later */
  readonly isTransient: boolean

  constructor(message: string, status: number) {
    super(message)
    this.isTransient = status === 0 || status === 401 || status === 408 || status === 429 || status >= 500
  }
}

/**
 * Queue an operation for later sync when online
 *
 * @param operation - Type of operation (INSERT, UPDATE, DELETE)
 * @param table - Target table (tasks, categories)
 * @param entityId - ID of the entity being modified
 * @param payload - Operation data to be synced
 */
export async function queueOperation(
  operation: SyncQueueItem['operation'],
  table: SyncTable,
  entityId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const item: SyncQueueItem = {
    id: crypto.randomUUID(),
    operation,
    table,
    entityId,
    payload: JSON.stringify(payload),
    createdAt: nextQueueTimestamp(),
    retryCount: 0,
  }

  await db.syncQueue.put(item)
  emitSyncEvent('queued')

  if (import.meta.env.DEV) {
    console.log('[Today] Sync queue: added operation', {
      operation,
      table,
      entityId,
    })
  }
}

/**
 * Coalesce operations for the same entity
 * - DELETE wins: removes all other operations for that entity
 * - Multiple UPDATEs: keep only the latest
 * - INSERT followed by UPDATE: merge into single INSERT with updated payload
 * - INSERT followed by DELETE: cancel both out (no-op)
 * - DELETE followed by INSERT (undo): the INSERT wins
 *
 * @param items - Array of sync queue items
 * @returns Coalesced array with redundant operations removed
 */
export function coalesceOperations(items: SyncQueueItem[]): SyncQueueItem[] {
  const entityOps = new Map<string, SyncQueueItem[]>()

  // Group operations by entityId
  for (const item of items) {
    const key = `${item.table}:${item.entityId}`
    if (!entityOps.has(key)) {
      entityOps.set(key, [])
    }
    entityOps.get(key)!.push(item)
  }

  const result: SyncQueueItem[] = []

  for (const [, allOps] of entityOps) {
    // Sort by createdAt to ensure correct order
    allOps.sort((a, b) => a.createdAt.localeCompare(b.createdAt))

    // An INSERT after a DELETE means the delete was undone: nothing before it matters
    const lastDelete = allOps.map(op => op.operation).lastIndexOf('DELETE')
    const restore = allOps.findIndex((op, i) => i > lastDelete && op.operation === 'INSERT')
    const ops = lastDelete !== -1 && restore !== -1 ? allOps.slice(restore) : allOps

    const hasDelete = ops.some(op => op.operation === 'DELETE')
    const hasInsert = ops.some(op => op.operation === 'INSERT')

    if (hasDelete) {
      if (hasInsert) {
        // INSERT followed by DELETE = no-op, skip entirely
        // The entity was created offline and deleted offline, never needs to sync
        if (import.meta.env.DEV) {
          console.log('[Today] Sync queue: coalesced INSERT+DELETE = no-op', {
            entityId: ops[0].entityId,
          })
        }
        continue
      }
      // DELETE wins - only keep the DELETE operation
      const deleteOp = ops.find(op => op.operation === 'DELETE')!
      result.push(deleteOp)
      continue
    }

    if (hasInsert) {
      // INSERT with potential UPDATEs - merge into single INSERT
      const insertOp = ops.find(op => op.operation === 'INSERT')!
      const updates = ops.filter(op => op.operation === 'UPDATE')

      if (updates.length > 0) {
        // Merge all UPDATE payloads into the INSERT
        let mergedPayload = JSON.parse(insertOp.payload)
        for (const update of updates) {
          mergedPayload = { ...mergedPayload, ...JSON.parse(update.payload) }
        }
        result.push({
          ...insertOp,
          payload: JSON.stringify(mergedPayload),
        })
      } else {
        result.push(insertOp)
      }
      continue
    }

    // Only UPDATEs - keep only the latest
    const latestUpdate = ops[ops.length - 1]
    // Merge all update payloads to capture all field changes
    let mergedPayload: Record<string, unknown> = {}
    for (const update of ops) {
      mergedPayload = { ...mergedPayload, ...JSON.parse(update.payload) }
    }
    result.push({
      ...latestUpdate,
      payload: JSON.stringify(mergedPayload),
    })
  }

  // Sort by createdAt for FIFO processing
  return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/**
 * Result of processing a single sync item
 */
interface ProcessItemResult {
  success: boolean
  conflict: boolean
}

/**
 * Process a single sync item against Supabase
 * Includes conflict detection for UPDATE operations (AC-7.4.5)
 *
 * @param item - Sync queue item to process
 * @param userId - User ID for the operation
 * @returns Result indicating success and whether a conflict was resolved
 * @throws Error if the operation fails
 */
async function processSyncItem(
  item: SyncQueueItem,
  userId: string
): Promise<ProcessItemResult> {
  const payload = JSON.parse(item.payload)

  // AC-7.4.5: Conflict detection for tasks that were edited a while ago (offline)
  const update = async (): Promise<ProcessItemResult> => {
    const age = Date.now() - Date.parse(item.createdAt)
    if (item.table === 'tasks' && age > CONFLICT_CHECK_AGE_MS) {
      const conflictResolved = await checkAndResolveConflict(item.entityId, userId)
      if (conflictResolved) {
        // Server version wins - don't push local changes
        return { success: true, conflict: true }
      }
    }

    const { error, status } = await supabase
      .from(item.table)
      .update(payload)
      .eq('id', item.entityId)
      .eq('user_id', userId)
    if (error) {
      throw new SyncOperationError(`UPDATE failed: ${error.message}`, status)
    }
    return { success: true, conflict: false }
  }

  switch (item.operation) {
    case 'INSERT': {
      payload.user_id = userId
      let { error, status } = await supabase.from(item.table).insert(payload)
      if (item.table === 'time_entries' && error?.code === FOREIGN_KEY_VIOLATION) {
        // The task was deleted while its time was tracked; the entry keeps its name
        payload.task_id = null
        ;({ error, status } = await supabase.from(item.table).insert(payload))
      }
      if (error?.code === UNIQUE_VIOLATION) {
        // An earlier attempt reached the server but its response was lost
        return update()
      }
      if (error) {
        throw new SyncOperationError(`INSERT failed: ${error.message}`, status)
      }
      return { success: true, conflict: false }
    }
    case 'UPDATE':
      return update()
    case 'DELETE': {
      const { error, status } = await supabase
        .from(item.table)
        .delete()
        .eq('id', item.entityId)
        .eq('user_id', userId)
      if (error) {
        throw new SyncOperationError(`DELETE failed: ${error.message}`, status)
      }
      return { success: true, conflict: false }
    }
  }
}

/**
 * Check for conflict and resolve using last-write-wins strategy
 * AC-7.4.5: Server wins when server updated_at > local _localUpdatedAt
 *
 * @param entityId - Task ID to check
 * @param userId - User ID for the operation
 * @returns true if conflict was detected and resolved (server wins), false otherwise
 */
async function checkAndResolveConflict(
  entityId: string,
  userId: string
): Promise<boolean> {
  try {
    // Fetch server version timestamp
    const { data: serverTask, error: fetchError } = await supabase
      .from('tasks')
      .select('updated_at')
      .eq('id', entityId)
      .eq('user_id', userId)
      .single()

    if (fetchError || !serverTask) {
      // Task doesn't exist on server or error - no conflict
      return false
    }

    // Get local version
    const localTask = await db.tasks.get(entityId)
    if (!localTask) {
      // Local task not found - no conflict
      return false
    }

    const serverTime = new Date(serverTask.updated_at).getTime()
    const localTime = new Date(localTask._localUpdatedAt).getTime()

    if (import.meta.env.DEV) {
      console.log('[Today] Conflict check:', {
        entityId,
        serverTime: serverTask.updated_at,
        localTime: localTask._localUpdatedAt,
        serverWins: serverTime > localTime,
      })
    }

    // AC-7.4.5: Server wins if server has newer timestamp
    if (serverTime > localTime) {
      // Fetch full server version
      const { data: fullServerTask, error: fullError } = await supabase
        .from('tasks')
        .select('*')
        .eq('id', entityId)
        .eq('user_id', userId)
        .single()

      if (fullError || !fullServerTask) {
        // Can't fetch full task - let the update proceed
        return false
      }

      // Update local IndexedDB with server data
      const updatedLocalTask: LocalTask = {
        id: fullServerTask.id,
        user_id: fullServerTask.user_id,
        text: fullServerTask.text,
        created_at: fullServerTask.created_at,
        deferred_to: fullServerTask.deferred_to,
        category: fullServerTask.category,
        completed_at: fullServerTask.completed_at,
        updated_at: fullServerTask.updated_at,
        notes: fullServerTask.notes,
        sort_order: fullServerTask.sort_order ?? Date.parse(fullServerTask.created_at),
        _syncStatus: 'synced',
        _localUpdatedAt: fullServerTask.updated_at,
      }

      await db.tasks.put(updatedLocalTask)

      if (import.meta.env.DEV) {
        console.log('[Today] Conflict resolved: server wins', { entityId })
      }

      // Notify user via callback (AC-7.4.5)
      if (onConflictCallback) {
        onConflictCallback('Task updated from another device')
      }

      return true
    }

    return false
  } catch (error) {
    if (import.meta.env.DEV) {
      console.error('[Today] Conflict check failed:', error)
    }
    // On error, let the update proceed
    return false
  }
}

let retryTimer: ReturnType<typeof setTimeout> | null = null
let consecutiveFailures = 0

/**
 * Schedule another attempt with exponential backoff.
 * There is only ever one timer, so failures can't pile up into parallel runs.
 */
function scheduleRetry(): void {
  const delay = RETRY_DELAYS[Math.min(consecutiveFailures, RETRY_DELAYS.length - 1)]
  consecutiveFailures++

  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = setTimeout(() => {
    retryTimer = null
    // When offline, the 'online' event starts the next attempt
    if (navigator.onLine && queueUserId) {
      processQueue(queueUserId)
    }
  }, delay)
}

let queueUserId: string | null = null
let activeRun: Promise<SyncResult> | null = null
let rerunRequested = false

/**
 * Process the sync queue
 * - Only one run at a time: calls made during a run join it, and anything they
 *   queued is picked up before that run ends
 * - Coalesces operations to minimize API calls
 * - Processes in FIFO order
 * - Retries failed operations with exponential backoff
 * - Updates IndexedDB sync status on success
 * - Detects and resolves conflicts (AC-7.4.5)
 *
 * @param userId - User ID for all operations
 * @returns Result with processed, failed, remaining, and conflicts counts
 */
export function processQueue(userId: string): Promise<SyncResult> {
  queueUserId = userId

  if (activeRun) {
    rerunRequested = true
    return activeRun
  }

  const run = async (): Promise<SyncResult> => {
    const total: SyncResult = { processed: 0, failed: 0, remaining: 0, conflicts: 0, willRetry: false }
    try {
      do {
        rerunRequested = false
        const pass = await processPendingItems(queueUserId ?? userId)
        total.processed += pass.processed
        total.failed += pass.failed
        total.conflicts += pass.conflicts
        total.willRetry = pass.willRetry
        total.remaining = await db.syncQueue.count()
      } while (rerunRequested && !total.willRetry)
    } finally {
      activeRun = null
    }

    if (total.willRetry) {
      scheduleRetry()
    } else {
      consecutiveFailures = 0
    }
    if (total.conflicts > 0) emitSyncEvent('conflict')
    if (total.failed > 0) emitSyncEvent('dropped')
    if (import.meta.env.DEV) {
      console.log('[Today] Sync queue: complete', total)
    }
    return total
  }

  activeRun = run()
  return activeRun
}

/** Send everything that is in the queue right now */
async function processPendingItems(userId: string): Promise<Omit<SyncResult, 'remaining'>> {
  const result = { processed: 0, failed: 0, conflicts: 0, willRetry: false }

  const items = await db.syncQueue.orderBy('createdAt').toArray()
  if (items.length === 0) return result

  // Without a session, writes are silently ignored by the server's row-level security
  if (!(await hasActiveSession(userId))) {
    result.willRetry = true
    return result
  }

  const entityKey = (item: SyncQueueItem) => `${item.table}:${item.entityId}`
  const coalesced = coalesceOperations(items)

  // Entities that cancelled out (created and deleted before syncing) need no request
  const toSend = new Set(coalesced.map(entityKey))
  const doneIds = items.filter(item => !toSend.has(entityKey(item))).map(item => item.id)
  await db.syncQueue.bulkDelete(doneIds)

  for (const item of coalesced) {
    const originalIds = items.filter(i => entityKey(i) === entityKey(item)).map(i => i.id)

    try {
      const { conflict } = await processSyncItem(item, userId)

      if (conflict) {
        result.conflicts++
      } else if (item.operation !== 'DELETE') {
        if (item.table === 'tasks') {
          await db.tasks.update(item.entityId, { _syncStatus: 'synced' })
        } else if (item.table === 'time_entries') {
          // Epic 4: Update time entry sync status in separate IndexedDB
          await updateTimeEntrySyncStatus(item.entityId, 'synced', new Date().toISOString())
        }
      }

      // Removed one by one so an interrupted run never repeats finished work
      await db.syncQueue.bulkDelete(originalIds)
      result.processed++
    } catch (error) {
      console.error('[Today] Sync queue: operation failed', item.operation, item.entityId, error)

      if (error instanceof SyncOperationError && !error.isTransient) {
        // The server rejected this one operation; the others can still go through
        if (item.retryCount >= MAX_RETRIES) {
          await db.syncQueue.bulkDelete(originalIds)
          result.failed++
        } else {
          await db.syncQueue.update(item.id, { retryCount: item.retryCount + 1 })
          result.willRetry = true
        }
        continue
      }

      // Connection problem: every other operation would fail the same way
      result.willRetry = true
      break
    }
  }

  return result
}

/**
 * Get the current count of pending sync operations
 */
export async function getPendingCount(): Promise<number> {
  return db.syncQueue.count()
}

/**
 * Clear all items from the sync queue
 * Use with caution - this will discard all pending operations
 */
export async function clearQueue(): Promise<void> {
  await db.syncQueue.clear()

  if (import.meta.env.DEV) {
    console.log('[Today] Sync queue: cleared')
  }
}
