import { createHandler } from './handler'

/**
 * Cloudflare Pages entry point, built to dist/_worker.js and deployed with the app.
 * public/_routes.json limits it to the MCP paths; everything else is served statically.
 */
interface Env {
  ASSETS: { fetch: (request: Request) => Promise<Response> }
}

const handle = createHandler({
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
})

export default {
  fetch: async (request: Request, env: Env): Promise<Response> =>
    (await handle(request)) ?? env.ASSETS.fetch(request),
}
