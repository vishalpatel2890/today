import { createClient, type User } from '@supabase/supabase-js'
import type { Database } from '../types/database'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables')
}

const AUTH_STORAGE_KEY = 'today-app-auth'
const REQUEST_TIMEOUT_MS = 20_000

/**
 * fetch with an upper bound. Browsers can leave a request pending for minutes on
 * a dead connection, which would stall startup and the whole sync queue behind it.
 */
const fetchWithTimeout: typeof fetch = (input, init) => {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS)

  if (init?.signal?.aborted) abort()
  init?.signal?.addEventListener('abort', abort, { once: true })

  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer)
  })
}

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    storageKey: AUTH_STORAGE_KEY,
  },
  global: { fetch: fetchWithTimeout },
})

/**
 * The user of the persisted session, read synchronously and without a network call.
 *
 * supabase.auth.getSession() refreshes an expired token before resolving, and
 * resolves to null if that refresh fails for a temporary reason (e.g. offline).
 * It only removes the stored session when the session is really gone, so storage
 * is what tells "can't reach the server" apart from "signed out".
 */
export const getStoredUser = (): User | null => {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY)
    if (!raw) return null
    const user = (JSON.parse(raw) as { user?: User }).user
    return user?.id ? user : null
  } catch {
    return null
  }
}

/** Whether requests made now would be authenticated as this user */
export const hasActiveSession = async (userId: string): Promise<boolean> => {
  const { data } = await supabase.auth.getSession()
  return data.session?.user.id === userId
}
