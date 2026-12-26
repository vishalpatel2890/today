import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js'
import type { Database } from '../src/types/database'
import { createServer } from './server'

export const MCP_PATH = '/mcp'
const METADATA_PATH = '/.well-known/oauth-protected-resource'
const REQUEST_TIMEOUT_MS = 20_000

interface Config {
  supabaseUrl: string
  supabaseAnonKey: string
}

const fetchWithTimeout: typeof fetch = (input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })

/**
 * The remote MCP endpoint. Supabase Auth is the OAuth server: clients get their token
 * there, and it is passed on to the database, where row-level security applies as in
 * the app. Nothing is stored here and there are no privileged keys.
 *
 * Returns null for requests that are for something else.
 */
export const createHandler = ({ supabaseUrl, supabaseAnonKey }: Config) => {
  /** Tells clients where to sign in (RFC 9728) */
  const describeResource = (origin: string) =>
    json({
      resource: `${origin}${MCP_PATH}`,
      resource_name: 'Today',
      authorization_servers: [`${supabaseUrl.replace(/\/$/, '')}/auth/v1`],
      scopes_supported: ['email'],
      bearer_methods_supported: ['header'],
    })

  const handleMcp = async (request: Request, origin: string): Promise<Response> => {
    const unauthorized = () => {
      const metadata = `resource_metadata="${origin}${METADATA_PATH}${MCP_PATH}"`
      return json({ error: 'invalid_token' }, 401, {
        'WWW-Authenticate': `Bearer error="invalid_token", ${metadata}`,
      })
    }

    const token = request.headers.get('Authorization')?.match(/^Bearer +(\S+)$/i)?.[1]
    if (!token) return unauthorized()

    // Every request stands alone, so there are no event streams or sessions to manage
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' })

    const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` }, fetch: fetchWithTimeout },
    })

    // Asks the auth server, so tokens of ended sessions stop working right away
    const { data, error } = await supabase.auth.getUser(token)
    if (error && isAuthRetryableFetchError(error)) {
      // Not the token's fault: a 401 would make the client sign in again
      return json({ error: 'temporarily_unavailable' }, 503, { 'Retry-After': '5' })
    }
    if (error || !data.user) return unauthorized()

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    const server = createServer(supabase, data.user)
    try {
      await server.connect(transport)
      return await transport.handleRequest(request)
    } finally {
      await server.close()
    }
  }

  return async (request: Request): Promise<Response | null> => {
    const { origin, pathname } = new URL(request.url)
    if (pathname === MCP_PATH) return handleMcp(request, origin)
    if (pathname === METADATA_PATH || pathname === `${METADATA_PATH}${MCP_PATH}`) return describeResource(origin)
    return null
  }
}
