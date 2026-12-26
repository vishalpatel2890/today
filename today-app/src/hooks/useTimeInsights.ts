import { useState, useEffect, useMemo, useCallback } from 'react'
import type { TimeEntry, TimeInsights } from '../types/timeTracking'
import { getTimeEntriesByUserId, bulkUpsertTimeEntries } from '../lib/timeTrackingDb'
import { fetchTimeEntries as fetchTimeEntriesFromSupabase } from '../lib/supabaseTimeEntries'
import { computeInsights, type InsightFilters } from '../lib/insights'

export type { InsightFilters }

/**
 * Return type for useTimeInsights hook
 */
export interface UseTimeInsightsReturn {
  /** Aggregated time insights, or null if loading/error */
  insights: TimeInsights | null
  /** Whether the hook is loading entries from IndexedDB */
  isLoading: boolean
  /** Error if fetching entries failed */
  error: Error | null
  /** Refetch entries and recalculate insights */
  refetch: () => void
  /** Raw time entries for deriving filter options - Story 3.3 */
  entries: TimeEntry[]
  /** Remove an entry from local state (optimistic update) */
  removeEntry: (id: string) => void
  /** Update an entry in local state (optimistic update) */
  updateEntryLocal: (id: string, updates: Partial<TimeEntry>) => void
}

/**
 * Hook for aggregating time entry data into insights
 *
 * Provides:
 * - Total time tracked today
 * - Total time tracked this week
 * - Average time per day (based on days with entries, not calendar days)
 * - Breakdown by task for today
 * - Breakdown by date for the week
 * - Recent entries (limited to 20)
 *
 * Implementation follows ADR-TT-004:
 * - Client-side aggregation using useMemo
 * - Optimized for < 1000 entries/year
 * - Fetches from Supabase (source of truth) when online
 * - Falls back to user-filtered IndexedDB when offline
 *
 * Data Isolation Fix:
 * - Always filters by userId to prevent data leakage between users
 * - Source: notes/sprint-artifacts/tech-spec-time-entries-data-isolation.md
 *
 * @param userId - The current user's ID (required for data isolation)
 * @param filters - Optional filters to apply to entries
 * @param filters.datePreset - Date preset filter (today, yesterday, week, month)
 * @param filters.customRange - Custom date range filter (takes precedence when datePreset is null)
 *
 * Source: notes/architecture-time-tracking.md#ADR-TT-004
 * Source: notes/sprint-artifacts/tech-spec-epic-2.md#Story 2.2
 * Source: notes/sprint-artifacts/tech-spec-epic-3-insights-filtering.md#Story 3.1
 */
export function useTimeInsights(userId: string | null, filters?: InsightFilters): UseTimeInsightsReturn {
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  // Fetch entries from Supabase (online) or IndexedDB (offline)
  // Always filtered by userId for data isolation
  useEffect(() => {
    let mounted = true

    const fetchEntries = async () => {
      // No user = no entries (prevents data leakage)
      if (!userId) {
        setEntries([])
        setIsLoading(false)
        return
      }

      try {
        setIsLoading(true)
        setError(null)

        // Show what is on this device right away
        const cached = await getTimeEntriesByUserId(userId)
        if (mounted && (cached.length > 0 || !navigator.onLine)) {
          setEntries(cached)
          setIsLoading(false)
        }
        if (!navigator.onLine) return

        // Then refresh from Supabase (source of truth with RLS)
        let remote: TimeEntry[]
        try {
          remote = await fetchTimeEntriesFromSupabase(userId)
        } catch (supabaseError) {
          console.warn('[Today] TimeInsights: Supabase fetch failed, using cache', supabaseError)
          if (mounted) setIsLoading(false)
          return
        }

        // Entries that haven't synced yet are newer than the server's version
        const unsynced = (await getTimeEntriesByUserId(userId)).filter(
          (e) => e._syncStatus !== 'synced'
        )
        const unsyncedIds = new Set(unsynced.map((e) => e.id))
        const upToDate = remote.filter((e) => !unsyncedIds.has(e.id))

        if (mounted) {
          setEntries([...unsynced, ...upToDate])
          setIsLoading(false)
        }

        // Cache in IndexedDB for offline use and local edits
        if (upToDate.length > 0) {
          await bulkUpsertTimeEntries(
            upToDate.map((e) => ({ ...e, _syncStatus: 'synced' as const }))
          )
        }
      } catch (err) {
        console.error('[Today] TimeInsights: Failed to load entries', err)
        if (mounted) {
          setError(err instanceof Error ? err : new Error('Failed to load time entries'))
          setIsLoading(false)
        }
      }
    }

    fetchEntries()

    return () => {
      mounted = false
    }
  }, [userId, refreshKey])

  // Refetch function for manual refresh
  const refetch = useCallback(() => {
    setRefreshKey((k) => k + 1)
  }, [])

  // Optimistic update: remove an entry from local state immediately
  const removeEntry = useCallback((id: string) => {
    setEntries((prev) => prev.filter((e) => e.id !== id))
  }, [])

  // Optimistic update: update an entry in local state immediately
  const updateEntryLocal = useCallback((id: string, updates: Partial<TimeEntry>) => {
    setEntries((prev) =>
      prev.map((e) => (e.id === id ? { ...e, ...updates } : e))
    )
  }, [])

  // Calculate insights using useMemo (per ADR-TT-004)
  const insights = useMemo<TimeInsights | null>(() => {
    if (isLoading || error) return null

    return computeInsights(entries, filters)
  }, [entries, isLoading, error, filters?.datePreset, filters?.customRange, filters?.taskIds, filters?.category, filters?.taskCategories])

  return {
    insights,
    isLoading,
    error,
    refetch,
    entries,
    removeEntry,
    updateEntryLocal,
  }
}
