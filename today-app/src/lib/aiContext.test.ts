import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteAiContext, refreshAiContext, restoreAiContext } from './aiContext'
import { db, type LocalAiContext } from './db'

const server = vi.hoisted(() => ({ rows: [] as LocalAiContext[], downloaded: [] as string[], hasSession: true }))

vi.mock('./supabase', () => ({
  hasActiveSession: async () => server.hasSession,
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            range: async (from: number, to: number) => ({
              data: server.rows.slice(from, to + 1).map(({ id, updated_at }) => ({ id, updated_at })),
              error: null,
              count: server.rows.length,
            }),
          }),
        }),
        in: async (_column: string, ids: string[]) => {
          server.downloaded.push(...ids)
          return { data: server.rows.filter(row => ids.includes(row.id)), error: null }
        },
      }),
    }),
  },
}))

const entry = (id: string, markdown = 'v1', updated_at = '2026-01-01T00:00:00Z'): LocalAiContext => ({
  id, markdown, updated_at, user_id: 'u', task_id: 't', source: 'Claude', created_at: '2026-01-01T00:00:00Z',
})
const cachedIds = async () => (await db.aiContext.toArray()).map(e => e.id).sort()

describe('aiContext', () => {
  beforeEach(() => {
    server.rows = []
    server.downloaded = []
    server.hasSession = true
  })

  it('downloads only what changed and drops what was removed', async () => {
    server.rows = [entry('a'), entry('b')]
    await refreshAiContext('u')
    expect(await cachedIds()).toEqual(['a', 'b'])

    server.downloaded = []
    server.rows = [entry('a', 'v2', '2026-01-02T00:00:00Z'), entry('c')]
    await refreshAiContext('u')
    expect(await cachedIds()).toEqual(['a', 'c'])
    expect(server.downloaded.sort()).toEqual(['a', 'c'])
    expect((await db.aiContext.get('a'))?.markdown).toBe('v2')
  })

  it('keeps the cache when signed out', async () => {
    await db.aiContext.put(entry('a'))
    server.hasSession = false
    await refreshAiContext('u')
    expect(await cachedIds()).toEqual(['a'])
  })

  it('does not bring back an entry whose deletion is still queued', async () => {
    server.rows = [entry('a')]
    await refreshAiContext('u')
    await deleteAiContext('a')
    await refreshAiContext('u')
    expect(await cachedIds()).toEqual([])
  })

  it('does not drop a restored entry the server lacks', async () => {
    await restoreAiContext([entry('a')])
    await refreshAiContext('u')
    expect(await cachedIds()).toEqual(['a'])
  })
})
