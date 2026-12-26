import { useState, useEffect, useCallback, useRef } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  processQueue,
  getPendingCount,
  setConflictCallback,
  onSyncEvent,
  type SyncResult,
} from '../lib/syncQueue'
import { useToast } from '../contexts/ToastContext'

/**
 * Hook that drives the sync queue. Mount it once.
 *
 * Provides:
 * - pendingCount: Number of operations waiting to sync (always live)
 * - isSyncing: Whether a catch-up sync is running (startup or reconnect)
 * - lastSyncResult: Result of the last catch-up sync
 * - triggerSync: Manually trigger a catch-up sync
 *
 * The queue is processed:
 * - As soon as an operation is queued, quietly in the background
 * - On mount and when the device comes back online
 *
 * AC-7.4.5: Registers conflict callback for toast notifications
 */
export function useSyncQueue(userId: string | null) {
  const { addToast } = useToast()
  const pendingCount = useLiveQuery(getPendingCount, [], 0)
  const [isSyncing, setIsSyncing] = useState(false)
  const [lastSyncResult, setLastSyncResult] = useState<SyncResult | null>(null)
  const isSyncingRef = useRef(false)

  // Register conflict callback for toast notifications (AC-7.4.5)
  useEffect(() => {
    setConflictCallback((message: string) => addToast(message))
    return () => setConflictCallback(null)
  }, [addToast])

  const triggerSync = useCallback(async () => {
    if (!userId || isSyncingRef.current) return null

    isSyncingRef.current = true
    setIsSyncing(true)
    try {
      const result = await processQueue(userId)
      setLastSyncResult(result)
      // AC-4.1.10: Show toast if any items failed to sync
      if (result.willRetry) {
        addToast('Sync failed. Will retry automatically.', { type: 'error' })
      }
      return result
    } catch (error) {
      console.error('[Today] useSyncQueue: sync failed', error)
      addToast('Sync failed. Will retry automatically.', { type: 'error' })
      return null
    } finally {
      isSyncingRef.current = false
      setIsSyncing(false)
    }
  }, [userId, addToast])

  // Send new operations right away
  useEffect(() => {
    if (!userId) return

    return onSyncEvent(event => {
      if (event === 'dropped') {
        addToast("Some changes couldn't be saved to the cloud.", { type: 'error' })
      } else if (event === 'queued' && navigator.onLine) {
        processQueue(userId).catch(error => {
          console.error('[Today] useSyncQueue: background sync failed', error)
        })
      }
    })
  }, [userId, addToast])

  // Catch up on mount and when coming back online
  useEffect(() => {
    if (navigator.onLine) triggerSync()

    window.addEventListener('online', triggerSync)
    return () => window.removeEventListener('online', triggerSync)
  }, [triggerSync])

  return { pendingCount, isSyncing, lastSyncResult, triggerSync }
}
