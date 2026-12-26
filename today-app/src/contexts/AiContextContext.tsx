import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type LocalAiContext } from '../lib/db'
import { refreshAiContext } from '../lib/aiContext'
import { supabase } from '../lib/supabase'

const NO_ENTRIES: LocalAiContext[] = []
const AiContextContext = createContext<Map<string, LocalAiContext[]>>(new Map())

const REFRESH_INTERVAL_MS = 5000

/** Keeps the AI context of all tasks up to date and available to task cards and notes */
export const AiContextProvider = ({ userId, children }: { userId: string | null; children: ReactNode }) => {
  const entries = useLiveQuery(
    () => (userId ? db.aiContext.where('user_id').equals(userId).toArray() : NO_ENTRIES),
    [userId],
    NO_ENTRIES
  )

  const byTask = useMemo(() => {
    const map = new Map<string, LocalAiContext[]>()
    const newestFirst = [...entries].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    for (const entry of newestFirst) map.set(entry.task_id, [...(map.get(entry.task_id) ?? []), entry])
    return map
  }, [entries])

  useEffect(() => {
    if (!userId) return
    let lastRefresh = 0

    const refresh = () => {
      if (!navigator.onLine) return
      lastRefresh = Date.now()
      refreshAiContext(userId).catch(error => console.error('[Today] AI context: refresh failed', error))
    }
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRefresh > REFRESH_INTERVAL_MS) refresh()
    }

    refresh()
    const table = { schema: 'public', table: 'task_context' }
    const filter = `user_id=eq.${userId}`
    const channel = supabase
      .channel('task-context-changes')
      .on('postgres_changes', { event: 'INSERT', ...table, filter }, refresh)
      .on('postgres_changes', { event: 'UPDATE', ...table, filter }, refresh)
      // Deletions can't be filtered by user; they carry only the id
      .on<LocalAiContext>('postgres_changes', { event: 'DELETE', ...table }, ({ old }) => {
        if (old.id) db.aiContext.delete(old.id)
      })
      .subscribe()
    document.addEventListener('visibilitychange', refreshOnReturn)
    window.addEventListener('focus', refreshOnReturn)
    window.addEventListener('online', refreshOnReturn)

    return () => {
      supabase.removeChannel(channel)
      document.removeEventListener('visibilitychange', refreshOnReturn)
      window.removeEventListener('focus', refreshOnReturn)
      window.removeEventListener('online', refreshOnReturn)
    }
  }, [userId])

  return <AiContextContext.Provider value={byTask}>{children}</AiContextContext.Provider>
}

/** A task's AI context, newest first */
// eslint-disable-next-line react-refresh/only-export-components
export const useAiContext = (taskId: string): LocalAiContext[] =>
  useContext(AiContextContext).get(taskId) ?? NO_ENTRIES
