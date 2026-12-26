import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import type { Database } from '../src/types/database'
import type { FileStore } from './files'

export type TodayClient = SupabaseClient<Database>

const SESSION_FILE = 'session.json'
const REQUEST_TIMEOUT_MS = 20_000

const fetchWithTimeout: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  return fetch(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  })
}

/** The app's Supabase client, with the session in a file instead of localStorage */
export const createTodayClient = (url: string, anonKey: string, files: FileStore): TodayClient =>
  createClient<Database>(url, anonKey, {
    auth: {
      persistSession: true,
      detectSessionInUrl: false,
      // Expired tokens are refreshed when next used; no timer needed
      autoRefreshToken: false,
      storageKey: SESSION_FILE,
      storage: {
        getItem: files.read,
        setItem: files.write,
        removeItem: files.remove,
      },
    },
    global: { fetch: fetchWithTimeout },
  })

/**
 * The signed-in user. Without a session, row-level security answers reads with zero rows
 * rather than an error, so every tool has to check this first.
 */
export const requireUser = async (supabase: TodayClient): Promise<User> => {
  const { data, error } = await supabase.auth.getSession()
  if (data.session) return data.session.user
  throw new Error(
    error
      ? `Could not refresh the Today sign-in: ${error.message}. If this keeps happening, run "npm run mcp:login" in today-app.`
      : 'Not signed in to Today. Ask the user to run "npm run mcp:login" in the today-app folder of the repository.'
  )
}

/** Email a sign-in code. Only for existing accounts: a new one would have no tasks. */
export const sendCode = async (supabase: TodayClient, email: string): Promise<void> => {
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
  if (!error) return
  if (error.code === 'otp_disabled' || error.code === 'user_not_found') {
    throw new Error(
      `There is no Today account for ${email}. Link the email in the app first (the sync icon in the header).`
    )
  }
  throw error
}

export const verifyCode = async (supabase: TodayClient, email: string, token: string): Promise<void> => {
  const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' })
  if (error) throw error
}

/** Local scope: the default would also sign the user out of the app on every device */
export const signOut = async (supabase: TodayClient): Promise<void> => {
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) throw error
}
