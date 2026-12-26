import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConsentPage } from './ConsentPage'

const { auth, oauth } = vi.hoisted(() => ({
  auth: { current: {} as Record<string, unknown> },
  oauth: { getAuthorizationDetails: vi.fn(), approveAuthorization: vi.fn(), denyAuthorization: vi.fn() },
}))
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth.current }))
vi.mock('../lib/supabase', () => ({ supabase: { auth: { oauth } } }))

beforeEach(() => {
  vi.resetAllMocks()
  window.history.replaceState(null, '', '/oauth/consent?authorization_id=abc')
  auth.current = { isLoading: false, isLinked: true, user: { id: 'u1', email: 'me@example.com' } }
  oauth.getAuthorizationDetails.mockResolvedValue({
    data: { client: { name: 'Claude' }, redirect_uri: 'https://claude.ai/api/mcp/auth_callback' },
    error: null,
  })
  oauth.approveAuthorization.mockResolvedValue({ data: {}, error: null })
  oauth.denyAuthorization.mockResolvedValue({ data: {}, error: null })
})

describe('ConsentPage', () => {
  it('shows who asks and where it leads, and grants nothing by itself', async () => {
    render(<ConsentPage />)
    expect(await screen.findByText('Claude')).toBeInTheDocument()
    expect(screen.getByText('claude.ai')).toBeInTheDocument()
    expect(screen.getByText(/me@example.com/)).toBeInTheDocument()
    expect(oauth.approveAuthorization).not.toHaveBeenCalled()
  })

  it('approves', async () => {
    render(<ConsentPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    expect(oauth.approveAuthorization).toHaveBeenCalledWith('abc')
  })

  it('denies', async () => {
    render(<ConsentPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Deny' }))
    expect(oauth.denyAuthorization).toHaveBeenCalledWith('abc')
    expect(oauth.approveAuthorization).not.toHaveBeenCalled()
  })

  it('asks anonymous users to sign in before touching the request', () => {
    auth.current = { isLoading: false, isLinked: false, user: { id: 'anon' } }
    render(<ConsentPage />)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(oauth.getAuthorizationDetails).not.toHaveBeenCalled()
  })

  it('reports expired and incomplete requests', async () => {
    oauth.getAuthorizationDetails.mockResolvedValue({ data: null, error: { message: 'authorization expired' } })
    const { unmount } = render(<ConsentPage />)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('expired'))
    unmount()
    window.history.replaceState(null, '', '/oauth/consent')
    render(<ConsentPage />)
    expect(screen.getByRole('alert')).toHaveTextContent('incomplete')
  })
})
