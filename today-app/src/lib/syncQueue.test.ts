import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { db, type SyncQueueItem } from './db'
import { supabase, hasActiveSession } from './supabase'
import {
  queueOperation,
  coalesceOperations,
  processQueue,
  getPendingCount,
  clearQueue,
} from './syncQueue'

// Mock supabase
vi.mock('./supabase', () => ({
  hasActiveSession: vi.fn(() => Promise.resolve(true)),
  supabase: {
    from: vi.fn(() => ({
      insert: vi.fn(() => Promise.resolve({ error: null })),
      update: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => Promise.resolve({ error: null })),
        })),
      })),
      delete: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => Promise.resolve({ error: null })),
        })),
      })),
    })),
  },
}))

describe('syncQueue', () => {
  describe('queueOperation', () => {
    it('should add an INSERT operation to the queue', async () => {
      await queueOperation('INSERT', 'tasks', 'task-1', { text: 'Test task' })

      const items = await db.syncQueue.toArray()
      expect(items).toHaveLength(1)
      expect(items[0].operation).toBe('INSERT')
      expect(items[0].table).toBe('tasks')
      expect(items[0].entityId).toBe('task-1')
      expect(JSON.parse(items[0].payload)).toEqual({ text: 'Test task' })
      expect(items[0].retryCount).toBe(0)
    })

    it('should add an UPDATE operation to the queue', async () => {
      await queueOperation('UPDATE', 'tasks', 'task-1', { completed_at: '2024-01-01' })

      const items = await db.syncQueue.toArray()
      expect(items).toHaveLength(1)
      expect(items[0].operation).toBe('UPDATE')
      expect(items[0].entityId).toBe('task-1')
    })

    it('should add a DELETE operation to the queue', async () => {
      await queueOperation('DELETE', 'tasks', 'task-1', {})

      const items = await db.syncQueue.toArray()
      expect(items).toHaveLength(1)
      expect(items[0].operation).toBe('DELETE')
      expect(items[0].entityId).toBe('task-1')
    })

    it('should handle category operations', async () => {
      await queueOperation('INSERT', 'categories', 'cat-1', { name: 'Work' })

      const items = await db.syncQueue.toArray()
      expect(items).toHaveLength(1)
      expect(items[0].table).toBe('categories')
    })
  })

  describe('coalesceOperations', () => {
    it('should keep only the latest UPDATE for the same entity', () => {
      const items: SyncQueueItem[] = [
        {
          id: '1',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'First' }),
          createdAt: '2024-01-01T00:00:00Z',
          retryCount: 0,
        },
        {
          id: '2',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'Second' }),
          createdAt: '2024-01-01T00:00:01Z',
          retryCount: 0,
        },
        {
          id: '3',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'Third' }),
          createdAt: '2024-01-01T00:00:02Z',
          retryCount: 0,
        },
      ]

      const result = coalesceOperations(items)
      expect(result).toHaveLength(1)
      // Latest payload with all merged fields
      expect(JSON.parse(result[0].payload)).toEqual({ text: 'Third' })
    })

    it('should merge multiple UPDATE payloads for the same entity', () => {
      const items: SyncQueueItem[] = [
        {
          id: '1',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'Updated text' }),
          createdAt: '2024-01-01T00:00:00Z',
          retryCount: 0,
        },
        {
          id: '2',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ completed_at: '2024-01-01' }),
          createdAt: '2024-01-01T00:00:01Z',
          retryCount: 0,
        },
      ]

      const result = coalesceOperations(items)
      expect(result).toHaveLength(1)
      // Both fields merged
      expect(JSON.parse(result[0].payload)).toEqual({
        text: 'Updated text',
        completed_at: '2024-01-01',
      })
    })

    it('should handle DELETE winning over UPDATEs', () => {
      const items: SyncQueueItem[] = [
        {
          id: '1',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'Updated' }),
          createdAt: '2024-01-01T00:00:00Z',
          retryCount: 0,
        },
        {
          id: '2',
          operation: 'DELETE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({}),
          createdAt: '2024-01-01T00:00:01Z',
          retryCount: 0,
        },
      ]

      const result = coalesceOperations(items)
      expect(result).toHaveLength(1)
      expect(result[0].operation).toBe('DELETE')
    })

    it('should cancel out INSERT followed by DELETE', () => {
      const items: SyncQueueItem[] = [
        {
          id: '1',
          operation: 'INSERT',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'New task' }),
          createdAt: '2024-01-01T00:00:00Z',
          retryCount: 0,
        },
        {
          id: '2',
          operation: 'DELETE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({}),
          createdAt: '2024-01-01T00:00:01Z',
          retryCount: 0,
        },
      ]

      const result = coalesceOperations(items)
      expect(result).toHaveLength(0)
    })

    it('should merge INSERT with subsequent UPDATEs', () => {
      const items: SyncQueueItem[] = [
        {
          id: '1',
          operation: 'INSERT',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'New task', id: 'task-1' }),
          createdAt: '2024-01-01T00:00:00Z',
          retryCount: 0,
        },
        {
          id: '2',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ completed_at: '2024-01-01' }),
          createdAt: '2024-01-01T00:00:01Z',
          retryCount: 0,
        },
      ]

      const result = coalesceOperations(items)
      expect(result).toHaveLength(1)
      expect(result[0].operation).toBe('INSERT')
      expect(JSON.parse(result[0].payload)).toEqual({
        text: 'New task',
        id: 'task-1',
        completed_at: '2024-01-01',
      })
    })

    it('should keep separate operations for different entities', () => {
      const items: SyncQueueItem[] = [
        {
          id: '1',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-1',
          payload: JSON.stringify({ text: 'Task 1' }),
          createdAt: '2024-01-01T00:00:00Z',
          retryCount: 0,
        },
        {
          id: '2',
          operation: 'UPDATE',
          table: 'tasks',
          entityId: 'task-2',
          payload: JSON.stringify({ text: 'Task 2' }),
          createdAt: '2024-01-01T00:00:01Z',
          retryCount: 0,
        },
      ]

      const result = coalesceOperations(items)
      expect(result).toHaveLength(2)
    })

    it('should keep operations for different tables separate', () => {
      const items: SyncQueueItem[] = [
        {
          id: '1',
          operation: 'INSERT',
          table: 'tasks',
          entityId: 'entity-1',
          payload: JSON.stringify({ text: 'Task' }),
          createdAt: '2024-01-01T00:00:00Z',
          retryCount: 0,
        },
        {
          id: '2',
          operation: 'INSERT',
          table: 'categories',
          entityId: 'entity-1',
          payload: JSON.stringify({ name: 'Category' }),
          createdAt: '2024-01-01T00:00:01Z',
          retryCount: 0,
        },
      ]

      const result = coalesceOperations(items)
      expect(result).toHaveLength(2)
    })
  })

  describe('getPendingCount', () => {
    it('should return 0 when queue is empty', async () => {
      const count = await getPendingCount()
      expect(count).toBe(0)
    })

    it('should return correct count after queuing operations', async () => {
      await queueOperation('INSERT', 'tasks', 'task-1', { text: 'Task 1' })
      await queueOperation('INSERT', 'tasks', 'task-2', { text: 'Task 2' })
      await queueOperation('UPDATE', 'tasks', 'task-1', { completed_at: '2024-01-01' })

      const count = await getPendingCount()
      expect(count).toBe(3)
    })
  })

  describe('clearQueue', () => {
    it('should clear all items from the queue', async () => {
      await queueOperation('INSERT', 'tasks', 'task-1', { text: 'Task 1' })
      await queueOperation('INSERT', 'tasks', 'task-2', { text: 'Task 2' })

      expect(await getPendingCount()).toBe(2)

      await clearQueue()

      expect(await getPendingCount()).toBe(0)
    })
  })

  describe('processQueue', () => {
    it('should process all items and clear the queue on success', async () => {
      await queueOperation('INSERT', 'tasks', 'task-1', { text: 'Task 1' })
      await queueOperation('UPDATE', 'tasks', 'task-1', { completed_at: '2024-01-01' })

      const result = await processQueue('user-123')

      // Coalescing should merge these into 1 operation
      expect(result.processed).toBeGreaterThanOrEqual(1)
      expect(result.failed).toBe(0)
      expect(result.remaining).toBe(0)
      expect(await getPendingCount()).toBe(0)
    })

    it('should return empty result when queue is empty', async () => {
      const result = await processQueue('user-123')

      expect(result.processed).toBe(0)
      expect(result.failed).toBe(0)
      expect(result.remaining).toBe(0)
      expect(result.conflicts).toBe(0)
    })

    it('should include conflicts count in result', async () => {
      // This test verifies the SyncResult structure includes conflicts
      const result = await processQueue('user-123')

      expect(result).toHaveProperty('conflicts')
      expect(typeof result.conflicts).toBe('number')
    })
  })
  describe('processQueue resilience', () => {
    type Reply = { error: { code: string; message: string } | null; status: number }
    const OK: Reply = { error: null, status: 200 }
    const OFFLINE: Reply = { error: { code: '', message: 'Failed to fetch' }, status: 0 }
    const REJECTED: Reply = { error: { code: '23514', message: 'check failed' }, status: 400 }
    const DUPLICATE: Reply = { error: { code: '23505', message: 'duplicate key' }, status: 409 }

    const sent: { op: string; payload?: Record<string, unknown> }[] = []
    let insertReply: (payload: Record<string, unknown>) => Reply | Promise<Reply>
    let updateReply: () => Reply

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      sent.length = 0
      insertReply = () => OK
      updateReply = () => OK
      const filtered = (reply: () => Reply) => ({ eq: () => ({ eq: async () => reply() }) })
      vi.mocked(supabase.from).mockImplementation((() => ({
        insert: async (payload: Record<string, unknown>) => {
          sent.push({ op: 'INSERT', payload })
          return insertReply(payload)
        },
        update: (payload: Record<string, unknown>) => {
          sent.push({ op: 'UPDATE', payload })
          return filtered(() => updateReply())
        },
        delete: () => {
          sent.push({ op: 'DELETE' })
          return filtered(() => OK)
        },
      })) as unknown as typeof supabase.from)
    })

    afterEach(() => {
      vi.clearAllTimers()
      vi.useRealTimers()
    })

    it('saves a time entry whose task was deleted, without the task', async () => {
      insertReply = payload =>
        payload.task_id ? { error: { code: '23503', message: 'foreign key' }, status: 409 } : OK
      await queueOperation('INSERT', 'time_entries', 'e1', { id: 'e1', task_id: 'gone', task_name: 'Gone' })

      expect(await processQueue('user-123')).toMatchObject({ processed: 1, remaining: 0 })
      expect(sent.at(-1)?.payload).toMatchObject({ task_id: null, task_name: 'Gone' })
    })

    it('clears a task that was created and deleted before syncing', async () => {
      await queueOperation('INSERT', 'tasks', 'a', { text: 'A' })
      await queueOperation('DELETE', 'tasks', 'a', {})

      await processQueue('user')

      expect(sent).toEqual([])
      expect(await getPendingCount()).toBe(0)
    })

    it('restores a task when its delete was undone', async () => {
      await queueOperation('DELETE', 'tasks', 'a', {})
      await queueOperation('INSERT', 'tasks', 'a', { text: 'A' })

      await processQueue('user')

      expect(sent.map(s => s.op)).toEqual(['INSERT'])
      expect(await getPendingCount()).toBe(0)
    })

    it('updates the row when an earlier insert already got through', async () => {
      insertReply = () => DUPLICATE
      await queueOperation('INSERT', 'tasks', 'a', { text: 'A' })

      const result = await processQueue('user')

      expect(sent.map(s => s.op)).toEqual(['INSERT', 'UPDATE'])
      expect(result.processed).toBe(1)
      expect(await getPendingCount()).toBe(0)
    })

    it('never gives up on changes because of connection problems', async () => {
      insertReply = () => OFFLINE
      await queueOperation('INSERT', 'tasks', 'a', { text: 'A' })

      for (let i = 0; i < 10; i++) {
        expect((await processQueue('user')).willRetry).toBe(true)
      }
      expect(await getPendingCount()).toBe(1)

      insertReply = () => OK
      expect((await processQueue('user')).processed).toBe(1)
      expect(await getPendingCount()).toBe(0)
    })

    it('sends the other changes when the server rejects one', async () => {
      insertReply = payload => (payload.text === 'bad' ? REJECTED : OK)
      await queueOperation('INSERT', 'tasks', 'bad', { text: 'bad' })
      await queueOperation('INSERT', 'tasks', 'good', { text: 'good' })

      expect((await processQueue('user')).processed).toBe(1)
      expect((await db.syncQueue.toArray()).map(i => i.entityId)).toEqual(['bad'])
    })

    it('sends nothing without a session', async () => {
      vi.mocked(hasActiveSession).mockResolvedValueOnce(false)
      await queueOperation('INSERT', 'tasks', 'a', { text: 'A' })

      expect((await processQueue('user')).willRetry).toBe(true)
      expect(sent).toEqual([])
      expect(await getPendingCount()).toBe(1)
    })

    it('sends each change once when runs overlap, including changes made meanwhile', async () => {
      await queueOperation('INSERT', 'tasks', 'a', { text: 'A' })
      insertReply = async payload => {
        if (payload.text === 'A') {
          await queueOperation('INSERT', 'tasks', 'b', { text: 'B' })
          void processQueue('user')
        }
        return OK
      }

      await Promise.all([processQueue('user'), processQueue('user')])

      expect(sent.map(s => s.payload?.text)).toEqual(['A', 'B'])
      expect(await getPendingCount()).toBe(0)
    })
  })
})
