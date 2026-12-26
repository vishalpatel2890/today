import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createFakeSupabase, USER_ID } from '../../mcp/fakeSupabase'
import { useTimeTracking } from '../hooks/useTimeTracking'
import { hasActiveSession } from './supabase'
import {
  clearActiveSession,
  loadActiveSession,
  saveActiveSession,
  timeTrackingDb,
} from './timeTrackingDb'
import { syncTimer } from './timerSync'

const server = vi.hoisted(() => ({ fetch: null as unknown as typeof fetch }))

// The real client, talking to a simulated server
vi.mock('./supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { TOKEN } = await import('../../mcp/fakeSupabase')
  return {
    hasActiveSession: vi.fn(),
    supabase: createClient('https://fake.supabase.co', 'anon', {
      auth: { persistSession: false },
      global: {
        headers: { Authorization: `Bearer ${TOKEN}` },
        fetch: (...args: Parameters<typeof fetch>) => server.fetch(...args),
      },
    }),
  }
})

const at = (time: string) => `2026-06-17T${time}:00.000Z`
const startHere = (name: string, time: string) =>
  saveActiveSession({ taskId: `task-${name}`, taskName: name, startTime: at(time), entryId: `entry-${name}` })
const timerElsewhere = (name: string, time: string) => ({
  user_id: USER_ID, entry_id: `entry-${name}`, task_id: `task-${name}`, task_name: name, start_time: at(time),
})

let fake: ReturnType<typeof createFakeSupabase>
const remoteNames = () => fake.tables.active_timers.map(t => t.task_name)
const localName = async () => (await loadActiveSession())?.taskName ?? null

beforeEach(async () => {
  await timeTrackingDb.activeSession.clear()
  await timeTrackingDb.timeEntries.clear()
  vi.mocked(hasActiveSession).mockResolvedValue(true)
  fake = createFakeSupabase()
  server.fetch = fake.fetch
})

describe('syncTimer', () => {
  it('shares a timer started here, and its stop', async () => {
    await startHere('a', '09:00')
    await syncTimer(USER_ID)
    await syncTimer(USER_ID)
    expect(fake.tables.active_timers).toMatchObject([timerElsewhere('a', '09:00')])

    await clearActiveSession()
    await syncTimer(USER_ID)
    expect(remoteNames()).toEqual([])
    expect(await timeTrackingDb.activeSession.count()).toBe(0)
  })

  it('shows a timer started elsewhere, and its stop', async () => {
    fake.tables.active_timers = [timerElsewhere('b', '09:00')]
    await syncTimer(USER_ID)
    expect(await loadActiveSession()).toMatchObject({ taskName: 'b', entryId: 'entry-b', isFromElsewhere: true })

    fake.tables.active_timers = []
    await syncTimer(USER_ID)
    expect(await loadActiveSession()).toBeNull()
  })

  it('stops a timer that was started elsewhere', async () => {
    fake.tables.active_timers = [timerElsewhere('b', '09:00')]
    await syncTimer(USER_ID)
    await clearActiveSession()
    await syncTimer(USER_ID)
    expect(remoteNames()).toEqual([])
    expect(await localName()).toBeNull()
  })

  it('does not remove a timer that was started after the one stopped here', async () => {
    await startHere('a', '09:00')
    await syncTimer(USER_ID)
    await clearActiveSession()
    fake.tables.active_timers = [timerElsewhere('b', '10:00')]
    await syncTimer(USER_ID)
    expect(remoteNames()).toEqual(['b'])
    expect(await localName()).toBe('b')
  })

  it('keeps the earlier of two timers', async () => {
    fake.tables.active_timers = [timerElsewhere('b', '09:00')]
    await startHere('a', '10:00')
    expect(await syncTimer(USER_ID)).toEqual({ kept: 'b', dropped: 'a' })
    expect([await localName(), remoteNames()]).toEqual(['b', ['b']])

    await clearActiveSession()
    await syncTimer(USER_ID)
    fake.tables.active_timers = [timerElsewhere('d', '12:00')]
    await startHere('c', '11:00')
    expect(await syncTimer(USER_ID)).toEqual({ kept: 'c', dropped: 'd' })
    expect([await localName(), remoteNames()]).toEqual(['c', ['c']])
    expect(await syncTimer(USER_ID)).toBeNull()
  })

  it('keeps the local timer while signed out or offline', async () => {
    await startHere('a', '09:00')
    await syncTimer(USER_ID)

    vi.mocked(hasActiveSession).mockResolvedValue(false)
    fake.tables.active_timers = []
    await syncTimer(USER_ID)
    expect(await localName()).toBe('a')

    vi.mocked(hasActiveSession).mockResolvedValue(true)
    server.fetch = async () => { throw new TypeError('offline') }
    await clearActiveSession()
    await expect(syncTimer(USER_ID)).rejects.toBeTruthy()

    // The stop still arrives later
    fake.tables.active_timers = [timerElsewhere('a', '09:00')]
    server.fetch = fake.fetch
    await syncTimer(USER_ID)
    expect(remoteNames()).toEqual([])
  })

  it('recovers when the response to a start is lost', async () => {
    await startHere('a', '09:00')
    server.fetch = async (input, init) => {
      const response = await fake.fetch(input, init)
      if (init?.method === 'POST') throw new TypeError('connection lost')
      return response
    }
    await expect(syncTimer(USER_ID)).rejects.toBeTruthy()
    server.fetch = fake.fetch
    expect(await syncTimer(USER_ID)).toBeNull()
    expect([await localName(), remoteNames()]).toEqual(['a', ['a']])
  })

  it('does not bring back a timer that is stopped during the sync', async () => {
    await startHere('a', '09:00')
    server.fetch = async (input, init) => {
      const response = await fake.fetch(input, init)
      if (init?.method === 'POST') await clearActiveSession()
      return response
    }
    await syncTimer(USER_ID)
    expect(await localName()).toBeNull()
    server.fetch = fake.fetch
    await syncTimer(USER_ID)
    expect([await localName(), remoteNames()]).toEqual([null, []])
  })

  it('shares timers that were running before this feature existed', async () => {
    await saveActiveSession({ taskId: 't', taskName: 'old', startTime: at('09:00') })
    await syncTimer(USER_ID)
    expect(fake.tables.active_timers[0].entry_id).toBe((await loadActiveSession())?.entryId)
  })
})

describe('useTimeTracking', () => {
  it('follows other devices, and saves the shared entry id on stop', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, writable: true, configurable: true })
    try {
      fake.tables.active_timers = [timerElsewhere('b', '09:00')]
      const { result } = renderHook(() => useTimeTracking({ userId: USER_ID }))
      await waitFor(() => expect(result.current.activeSession?.taskName).toBe('b'))

      let entry
      await act(async () => { entry = await result.current.stopTracking() })
      expect(entry).toMatchObject({ id: 'entry-b', task_name: 'b' })
      await waitFor(() => expect(remoteNames()).toEqual([]))
      expect(result.current.isTracking).toBe(false)

      await act(() => result.current.startTracking('t', 'mine'))
      await waitFor(() => expect(remoteNames()).toEqual(['mine']))

      fake.tables.active_timers = []
      act(() => { window.dispatchEvent(new Event('focus')) })
      await waitFor(() => expect(result.current.isTracking).toBe(false))
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: false, writable: true, configurable: true })
    }
  })

  it('works without the table: timers stay on this device', async () => {
    server.fetch = async () => Response.json({ code: 'PGRST205', message: 'no table' }, { status: 404 })
    await startHere('a', '09:00')
    expect(await syncTimer(USER_ID)).toBeNull()
    expect(await localName()).toBe('a')
  })
})
