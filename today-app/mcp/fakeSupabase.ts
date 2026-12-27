/** In-memory stand-in for the Supabase endpoints the MCP server uses (tests only) */
export type Row = Record<string, unknown> & { id?: string }
type Table = 'tasks' | 'categories' | 'time_entries' | 'active_timers' | 'task_context'

export const USER_ID = '11111111-1111-4111-8111-111111111111'
export const EMAIL = 'me@example.com'
export const TOKEN = 'valid-token'
export const TIME_ZONE = 'America/Los_Angeles'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

export const createFakeSupabase = (maxRows = 1000) => {
  const tables: Record<Table, Row[]> = { tasks: [], categories: [], time_entries: [], active_timers: [], task_context: [] }
  const app = { name: 'Claude' as string | null }
  // Like the database trigger: every write gets a new version, even within a millisecond
  let version = 0
  const nextVersion = () => new Date(Date.UTC(2026, 0, 1) + version++).toISOString().replace('Z', '+00:00')
  const user = { id: USER_ID, email: EMAIL, is_anonymous: false, user_metadata: { time_zone: TIME_ZONE } as Record<string, unknown> }

  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const text = await request.text()
    const body = text ? JSON.parse(text) : {}
    const [, api, , name] = url.pathname.split('/')
    const isSignedIn = request.headers.get('authorization') === `Bearer ${TOKEN}`
    if (api === 'auth') {
      return isSignedIn ? json(user) : json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, 403)
    }
    if (!isSignedIn) return json({ code: 'PGRST301', message: 'JWT invalid' }, 401)

    if (name === 'rpc') return json(app.name)
    const table = tables[name as Table]
    const wantsObject = request.headers.get('accept')?.includes('vnd.pgrst.object')
    const respond = (rows: Row[], status: number, headers = {}) => {
      if (request.method !== 'GET' && !request.headers.get('prefer')?.includes('return=representation')) {
        return json(null, 204)
      }
      if (!wantsObject) return json(rows, status, headers)
      return rows.length === 1
        ? json(rows[0], status)
        : json({ code: 'PGRST116', message: 'not a single row', details: `The result contains ${rows.length} rows` }, 406)
    }

    if (request.method === 'POST') {
      const conflictColumns = url.searchParams.get('on_conflict')?.split(',')
      const existing = conflictColumns && table.find(row => conflictColumns.every(column => row[column] === body[column]))
      if (existing) return respond([Object.assign(existing, body, { updated_at: nextVersion() })], 200)
      if (table.some(row => (name === 'active_timers' ? row.user_id === body.user_id : row.id === body.id))) {
        return json({ code: '23505', message: 'duplicate key' }, 409)
      }
      if (name === 'time_entries' && body.task_id && !tables.tasks.some(t => t.id === body.task_id)) {
        return json({ code: '23503', message: 'foreign key violation' }, 409)
      }
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: nextVersion(), ...body }
      table.push(row)
      return respond([row], 201)
    }

    let rows = table.filter(row =>
      [...url.searchParams].every(([column, value]) => !value.startsWith('eq.') || row[column] === value.slice(3))
    )
    if (request.method === 'PATCH') {
      rows.forEach(row => Object.assign(row, body, name === 'tasks' && { updated_at: nextVersion() }))
      return respond(rows, 200)
    }
    if (request.method === 'DELETE') {
      tables[name as Table] = table.filter(row => !rows.includes(row))
      return respond(rows, 200)
    }

    const total = rows.length
    const order = (url.searchParams.get('order') ?? '').split(',').filter(Boolean).map(o => o.split('.'))
    rows.sort((a, b) => {
      for (const [column, direction] of order) {
        const [x, y] = [a[column] as string, b[column] as string]
        if (x !== y) return (x < y ? -1 : 1) * (direction === 'desc' ? -1 : 1)
      }
      return 0
    })
    const offset = Number(url.searchParams.get('offset') ?? 0)
    rows = rows.slice(offset, offset + Math.min(maxRows, Number(url.searchParams.get('limit') ?? maxRows)))
    return respond(rows, 200, { 'content-range': `${offset}-${offset + rows.length - 1}/${total}` })
  }

  const fetch: typeof globalThis.fetch = (input, init) => handle(new Request(input, init))
  return { tables, user, app, fetch, handle }
}
