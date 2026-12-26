import { db, type LocalAiContext } from './db'
import { supabase, hasActiveSession } from './supabase'
import { queueOperation } from './syncQueue'

/**
 * AI context: what AI tools write about a task. Kept apart from the user's notes, so
 * neither can overwrite the other. The app only reads, deletes and restores entries.
 *
 * IndexedDB is a cache of the server's entries, and what the UI shows.
 */

const PAGE_SIZE = 1000
/** Ids go in the URL, which has a length limit */
const ID_CHUNK_SIZE = 100

/** Fetch id and version of every entry, page by page: the API caps rows per response */
const fetchVersions = async (userId: string) => {
  const versions: { id: string; updated_at: string }[] = []
  while (true) {
    const { data, error, count } = await supabase
      .from('task_context')
      .select('id, updated_at', { count: 'exact' })
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(versions.length, versions.length + PAGE_SIZE - 1)
    if (error) throw error
    versions.push(...(data ?? []))
    if (!data?.length || versions.length >= (count ?? 0)) return versions
  }
}

/** Bring the cache up to date, downloading only entries that changed */
export const refreshAiContext = async (userId: string): Promise<void> => {
  // Without a session the server answers with zero rows rather than an error
  if (!(await hasActiveSession(userId))) return

  const cachedBefore = await db.aiContext.where('user_id').equals(userId).toArray()
  const queuedBefore = await getQueuedIds()
  const versions = await fetchVersions(userId)

  const cachedVersion = new Map(cachedBefore.map(entry => [entry.id, entry.updated_at]))
  const changedIds = versions.filter(v => cachedVersion.get(v.id) !== v.updated_at).map(v => v.id)
  const changed: LocalAiContext[] = []
  for (let i = 0; i < changedIds.length; i += ID_CHUNK_SIZE) {
    const { data, error } = await supabase
      .from('task_context')
      .select('*')
      .in('id', changedIds.slice(i, i + ID_CHUNK_SIZE))
    if (error) throw error
    changed.push(...(data ?? []))
  }

  await db.transaction('rw', db.aiContext, db.syncQueue, async () => {
    // Entries deleted or restored here are ahead of what the server just said
    const queued = new Set([...queuedBefore, ...(await getQueuedIds())])
    const remoteIds = new Set(versions.map(v => v.id))
    await db.aiContext.bulkDelete(
      cachedBefore.map(entry => entry.id).filter(id => !remoteIds.has(id) && !queued.has(id))
    )
    await db.aiContext.bulkPut(changed.filter(entry => !queued.has(entry.id)))
  })
}

const getQueuedIds = async (): Promise<string[]> =>
  (await db.syncQueue.filter(item => item.table === 'task_context').toArray()).map(item => item.entityId)

// Queued first, so a refresh in between already knows about the change
export const deleteAiContext = async (id: string): Promise<void> => {
  await queueOperation('DELETE', 'task_context', id, {})
  await db.aiContext.delete(id)
}

/** Put deleted entries back, including those that went with a deleted task */
export const restoreAiContext = async (entries: LocalAiContext[]): Promise<void> => {
  for (const entry of entries) {
    await queueOperation('INSERT', 'task_context', entry.id, { ...entry })
    await db.aiContext.put(entry)
  }
}
