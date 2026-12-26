import { createContext, useContext, useState, useCallback, useRef, useEffect, useMemo, type ReactNode } from 'react'

/**
 * Toast message interface
 * AC-4.3.4, AC-4.3.5, AC-4.3.7
 */
export interface ToastMessage {
  id: string
  message: string
  type: 'success' | 'error'
  duration: number
  isExiting: boolean
  /** Optional button, e.g. Undo. Pressing it also dismisses the toast. */
  action?: ToastAction
}

export interface ToastAction {
  label: string
  onClick: () => void
}

interface ToastOptions {
  type?: 'success' | 'error'
  duration?: number
  action?: ToastAction
}

interface ToastActions {
  addToast: (message: string, options?: ToastOptions) => void
  removeToast: (id: string) => void
}

// Two contexts, so components that only add toasts don't re-render when one appears
const ToastActionsContext = createContext<ToastActions | null>(null)
const ToastListContext = createContext<ToastMessage[]>([])

const DEFAULT_DURATION = 3000 // AC-4.3.5: 3 seconds
const ACTION_DURATION = 6000 // Longer when there is something to press
const MAX_TOASTS = 3 // AC-4.3.7: Max 3 visible toasts
const EXIT_ANIMATION_DURATION = 300 // 300ms for slide-out animation

interface ToastProviderProps {
  children: ReactNode
}

/**
 * Toast Provider Component
 * Manages toast queue with auto-dismiss and stacking
 * AC-4.3.5: Auto-dismiss after 3 seconds
 * AC-4.3.7: Multiple toasts stack vertically (max 3)
 */
export const ToastProvider = ({ children }: ToastProviderProps) => {
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      timersRef.current.forEach(timer => clearTimeout(timer))
    }
  }, [])

  const removeToast = useCallback((id: string) => {
    // Clear the timer if exists
    const timer = timersRef.current.get(id)
    if (timer) {
      clearTimeout(timer)
      timersRef.current.delete(id)
    }

    // Start exit animation
    setToasts(prev => prev.map(t => t.id === id ? { ...t, isExiting: true } : t))

    // Remove after animation completes
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id))
    }, EXIT_ANIMATION_DURATION)
  }, [])

  const addToast = useCallback((
    message: string,
    options?: ToastOptions
  ) => {
    const id = crypto.randomUUID()
    const type = options?.type ?? 'success'
    const duration = options?.duration ?? (options?.action ? ACTION_DURATION : DEFAULT_DURATION)

    const newToast: ToastMessage = {
      id,
      message,
      type,
      duration,
      isExiting: false,
      action: options?.action,
    }

    setToasts(prev => {
      // If we're at max capacity, remove the oldest toast immediately
      let updated = [...prev]
      while (updated.length >= MAX_TOASTS) {
        const oldest = updated[0]
        // Clear its timer
        const timer = timersRef.current.get(oldest.id)
        if (timer) {
          clearTimeout(timer)
          timersRef.current.delete(oldest.id)
        }
        updated = updated.slice(1)
      }
      return [...updated, newToast]
    })

    // Set auto-dismiss timer
    const timer = setTimeout(() => {
      removeToast(id)
    }, duration)

    timersRef.current.set(id, timer)
  }, [removeToast])

  const actions = useMemo(() => ({ addToast, removeToast }), [addToast, removeToast])

  return (
    <ToastActionsContext.Provider value={actions}>
      <ToastListContext.Provider value={toasts}>{children}</ToastListContext.Provider>
    </ToastActionsContext.Provider>
  )
}

/**
 * Hook to add and remove toasts
 * Usage: const { addToast } = useToast()
 */
export const useToast = (): ToastActions => {
  const context = useContext(ToastActionsContext)
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider')
  }
  return context
}

/** The toasts currently on screen */
export const useToastList = (): ToastMessage[] => useContext(ToastListContext)
