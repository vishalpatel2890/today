import { supabase, hasActiveSession } from './supabase'
import {
  loadActiveSession,
  replaceActiveSession,
  getStoppedEntryIds,
  forgetStoppedEntry,
} from './timeTrackingDb'
import type { ActiveSession } from '../types/timeTracking'

/**
 * Keeps the running timer of this device in step with the one in Supabase, which is
 * shared with the user's other devices and the MCP server.
 *
 * Starting and stopping only touch local storage, so they work offline. This compares
 * the local state with the server afterwards, and can run at any time, any number of times.
 */

/** Two timers were started independently; the one that started first is kept */
export interface TimerConflict {
  kept: string
  dropped: string
}

const UNIQUE_VIOLATION = '23505'
const UNKNOWN_TABLE = 'PGRST205'

/** Set if the active_timers migration hasn't been run; timers then stay on this device */
let isUnavailable = false

type SharedSession = ActiveSession & { entryId: string }

const deleteRemote = async (userId: string, entryId: string): Promise<void> => {
  const { error } = await supabase
    .from('active_timers')
    .delete()
    .eq('user_id', userId)
    .eq('entry_id', entryId)
  if (error) throw error
}

const fetchRemote = async (userId: string): Promise<SharedSession | null> => {
  const { data, error } = await supabase
    .from('active_timers')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return data && {
    entryId: data.entry_id,
    taskId: data.task_id,
    taskName: data.task_name,
    startTime: data.start_time,
    isSynced: true,
    isFromElsewhere: true,
  }
}

/** Returns false if another timer got there first */
const insertRemote = async (userId: string, session: SharedSession): Promise<boolean> => {
  const { error } = await supabase.from('active_timers').insert({
    user_id: userId,
    entry_id: session.entryId,
    task_id: session.taskId,
    task_name: session.taskName,
    start_time: session.startTime,
  })
  if (error?.code === UNIQUE_VIOLATION) return false
  if (error) throw error
  return true
}

/** The local timer, giving timers from before they were shared an entry id */
const loadLocal = async (): Promise<SharedSession | null> => {
  const session = await loadActiveSession()
  if (!session) return null
  if (session.entryId) return { ...session, entryId: session.entryId }
  const identified = { ...session, entryId: crypto.randomUUID() }
  return (await replaceActiveSession(undefined, identified)) ? identified : loadLocal()
}

const reconcile = async (userId: string): Promise<TimerConflict | null> => {
  // Without a session the server answers with zero rows, which would look like "stopped"
  if (!(await hasActiveSession(userId))) return null

  for (const entryId of await getStoppedEntryIds()) {
    await deleteRemote(userId, entryId)
    await forgetStoppedEntry(entryId)
  }

  const local = await loadLocal()
  const remote = await fetchRemote(userId)

  if (!local) {
    if (remote) await replaceActiveSession(null, remote)
    return null
  }
  if (remote?.entryId === local.entryId) {
    if (!local.isSynced) await replaceActiveSession(local.entryId, { ...local, isSynced: true })
    return null
  }
  if (local.isSynced) {
    // It was on the server before, so it has been stopped (or replaced) somewhere else
    await replaceActiveSession(local.entryId, remote)
    return null
  }

  // The local timer is new to the server
  if (remote) {
    if (Date.parse(remote.startTime) <= Date.parse(local.startTime)) {
      const isReplaced = await replaceActiveSession(local.entryId, remote)
      return isReplaced ? { kept: remote.taskName, dropped: local.taskName } : null
    }
    await deleteRemote(userId, remote.entryId)
  }
  if (!(await insertRemote(userId, local))) return reconcile(userId)
  await replaceActiveSession(local.entryId, { ...local, isSynced: true })
  return remote && { kept: local.taskName, dropped: remote.taskName }
}

let lastRun: Promise<unknown> = Promise.resolve()

/**
 * Reconcile the running timer with the server. Runs one at a time, in order.
 * Local storage holds the result; rejects if the server can't be reached.
 */
export const syncTimer = (userId: string): Promise<TimerConflict | null> => {
  const run = lastRun.then(async () => {
    if (isUnavailable) return null
    try {
      return await reconcile(userId)
    } catch (error) {
      if ((error as { code?: string }).code !== UNKNOWN_TABLE) throw error
      console.warn('[Today] TimeTracking: active_timers does not exist, timers stay on this device')
      isUnavailable = true
      return null
    }
  })
  lastRun = run.catch(() => {})
  return run
}

/** Calls back when the timer is started or stopped somewhere else */
export const watchTimer = (userId: string, onChange: () => void): (() => void) => {
  const channel = supabase
    .channel('active-timer-changes')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'active_timers', filter: `user_id=eq.${userId}` },
      onChange
    )
    // Realtime can't filter deletions, so that is done here
    .on<{ user_id: string }>(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'active_timers' },
      payload => {
        if (payload.old.user_id === userId) onChange()
      }
    )
    .subscribe()

  return () => {
    supabase.removeChannel(channel)
  }
}
