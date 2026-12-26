/** In-memory stand-in for the Supabase REST and auth endpoints the MCP server uses (tests only) */
export type Row = Record<string, unknown> & { id: string }
type Table = 'tasks' | 'categories' | 'time_entries'

export const USER_ID = '11111111-1111-4111-8111-111111111111'
export const EMAIL = 'me@example.com'
export const OTP = '123456'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

const createSession = () => {
  const expires_at = Math.floor(Date.now() / 1000) + 3600
  return {
    access_token: `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url({ sub: USER_ID, exp: expires_at })}.c2ln`,
    refresh_token: 'refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at,
    user: { id: USER_ID, email: EMAIL, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' },
  }
}

export const createFakeSupabase = (maxRows = 1000) => {
  const tables: Record<Table, Row[]> = { tasks: [], categories: [], time_entries: [] }
  const requests: string[] = []

  const auth = (path: string, body: Record<string, unknown>) => {
    if (path === 'otp') {
      return body.email === EMAIL
        ? json({})
        : json({ code: 422, error_code: 'otp_disabled', msg: 'Signups not allowed for otp' }, 422)
    }
    if (path === 'verify' && body.token === OTP) return json(createSession())
    if (path === 'token' && body.refresh_token === 'refresh') return json(createSession())
    if (path === 'logout') return json(null, 204)
    return json({ code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' }, 403)
  }

  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    requests.push(`${request.method} ${url.pathname}${url.search}`)
    const text = await request.text()
    const body = text ? JSON.parse(text) : {}
    const [, api, , name] = url.pathname.split('/')
    if (api === 'auth') return auth(name, body)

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
      if (table.some(row => row.id === body.id)) {
        return json({ code: '23505', message: 'duplicate key' }, 409)
      }
      if (name === 'time_entries' && body.task_id && !tables.tasks.some(t => t.id === body.task_id)) {
        return json({ code: '23503', message: 'foreign key violation' }, 409)
      }
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body }
      table.push(row)
      return respond([row], 201)
    }

    let rows = table.filter(row =>
      [...url.searchParams].every(([column, value]) => !value.startsWith('eq.') || row[column] === value.slice(3))
    )
    if (request.method === 'PATCH') {
      rows.forEach(row => Object.assign(row, body))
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
  return { tables, requests, fetch, handle }
}
