import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { supabase } from '../lib/supabase'
import { LinkEmailModal } from './LinkEmailModal'

interface AuthorizationRequest {
  clientName: string
  /** Where the user is sent afterwards. The name is chosen by the client; this can't be faked. */
  destination: string | null
}

const getHost = (url: string | undefined): string | null => {
  try {
    return url ? new URL(url).host : null
  } catch {
    return null
  }
}

/**
 * Where Supabase Auth sends the user when an app (such as Claude, for the MCP server)
 * asks for access to their account. Shown at /oauth/consent.
 */
export const ConsentPage = () => {
  const auth = useAuth()
  const [authorizationId] = useState(() =>
    new URLSearchParams(window.location.search).get('authorization_id')
  )
  const [request, setRequest] = useState<AuthorizationRequest | null>(null)
  const [error, setError] = useState<string | null>(
    authorizationId ? null : 'This link is incomplete. Start again from the app you want to connect.'
  )
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [isResponding, setIsResponding] = useState(false)

  // The request is tied to whoever loads it first, so not to the anonymous account a new
  // browser starts with
  const userId = auth.isLinked ? auth.user?.id : undefined

  useEffect(() => {
    if (!authorizationId || !userId) return
    let cancelled = false

    const load = async () => {
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
      if (cancelled) return
      if (error || !data) {
        setError(error?.message ?? 'The request could not be loaded.')
      } else if (data.redirect_url) {
        // Approved before
        window.location.assign(data.redirect_url)
      } else {
        const { redirect_uri } = data as { redirect_uri?: string }
        setRequest({ clientName: data.client.name, destination: getHost(redirect_uri) })
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [authorizationId, userId])

  const respond = async (approve: boolean) => {
    if (!authorizationId) return
    setIsResponding(true)
    // Both send the browser back to the app that asked
    const { error } = approve
      ? await supabase.auth.oauth.approveAuthorization(authorizationId)
      : await supabase.auth.oauth.denyAuthorization(authorizationId)
    if (error) {
      setError(error.message)
      setIsResponding(false)
    }
  }

  const closeSignIn = useCallback(() => setIsSigningIn(false), [])

  const renderContent = () => {
    if (error) return <p role="alert" className="text-sm text-red-500">{error}</p>

    if (!auth.isLoading && !auth.isLinked) {
      return (
        <>
          <p className="mb-6 text-sm text-muted-foreground">
            Sign in with the email of your Today account to continue.
          </p>
          <button
            type="button"
            onClick={() => setIsSigningIn(true)}
            className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90"
          >
            Sign in
          </button>
        </>
      )
    }

    if (!request) return <p className="text-sm text-muted-foreground">Loading...</p>

    return (
      <>
        <p className="mb-4 text-sm text-foreground">
          <strong className="font-semibold">{request.clientName}</strong> wants to view, change and
          delete your tasks, notes, categories and time entries.
        </p>
        <p className="mb-6 text-sm text-muted-foreground">
          Signed in as {auth.user?.email}.
          {request.destination && <> You will be sent to <strong>{request.destination}</strong>.</>}{' '}
          Only allow this if you just started connecting it yourself.
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => respond(false)}
            disabled={isResponding}
            className="flex-1 rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-50"
          >
            Deny
          </button>
          <button
            type="button"
            onClick={() => respond(true)}
            disabled={isResponding}
            className="flex-1 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            Allow
          </button>
        </div>
      </>
    )
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <main className="w-full max-w-md rounded-lg bg-surface p-6 shadow-lg">
        <h1 className="mb-4 font-display text-lg font-semibold text-foreground">Connect to Today</h1>
        {renderContent()}
      </main>
      {isSigningIn && (
        <LinkEmailModal
          isOpen
          onClose={closeSignIn}
          onSubmit={auth.linkEmail}
          status={auth.linkingStatus}
          error={auth.linkingError}
          onReset={auth.resetLinkingStatus}
          otpStatus={auth.otpStatus}
          otpError={auth.otpError}
          pendingEmail={auth.pendingEmail}
          onVerifyOtp={auth.verifyOtp}
          onResendOtp={auth.resendOtp}
          onResetOtp={auth.resetOtpStatus}
        />
      )}
    </div>
  )
}
