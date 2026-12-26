import { useCallback, useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import X from 'lucide-react/dist/esm/icons/x'
import type { Task, TaskNotes } from '../types'
import { useToast } from '../contexts/ToastContext'
import { normalizeMarkdown, notesFromMarkdown, notesToMarkdown } from '../lib/notes'
import { useAiContext } from '../contexts/AiContextContext'
import { deleteAiContext, restoreAiContext } from '../lib/aiContext'
import type { LocalAiContext } from '../lib/db'
import { AiContextPanel } from './AiContextPanel'
import { NotesEditor } from './NotesEditor'

interface NotesModalProps {
  task: Task
  onClose: () => void
  onSave: (notes: TaskNotes | null) => void
}

const SAVE_DELAY_MS = 600

/**
 * NotesModal - a task's notes, always editable and saved while typing.
 * Mount it to open it; anything unsaved is saved when it goes away.
 */
export const NotesModal = ({ task, onClose, onSave }: NotesModalProps) => {
  const { addToast } = useToast()
  const aiContext = useAiContext(task.id)
  const [draft, setDraft] = useState(() => notesToMarkdown(task.notes))
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle')

  const originalRef = useRef(task.notes)
  /** The version the draft is based on */
  const baseRef = useRef(draft)
  /** Typed but not saved yet */
  const pendingRef = useRef<string | null>(null)
  /** Our own saves, which come back through sync and can arrive late */
  const ownSavesRef = useRef(new Set<string>())
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const callbacksRef = useRef({ onSave, addToast })
  useEffect(() => {
    callbacksRef.current = { onSave, addToast }
  }, [onSave, addToast])

  const saveNow = useCallback(() => {
    clearTimeout(timerRef.current)
    const markdown = pendingRef.current
    if (markdown === null) return
    pendingRef.current = null
    baseRef.current = markdown
    const notes = notesFromMarkdown(markdown)
    if (notes) ownSavesRef.current.add(notes.updatedAt)
    callbacksRef.current.onSave(notes)
    setStatus('saved')
  }, [])

  const handleChange = useCallback((markdown: string) => {
    pendingRef.current = markdown
    setDraft(markdown)
    setStatus('saving')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(saveNow, SAVE_DELAY_MS)
  }, [saveNow])

  // Take over changes made elsewhere (another device, an AI) while the notes are open
  useEffect(() => {
    if (task.notes && ownSavesRef.current.has(task.notes.updatedAt)) return
    const remote = notesToMarkdown(task.notes)
    const base = baseRef.current
    if (remote === base) return
    baseRef.current = remote

    if (pendingRef.current === null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraft(remote)
    } else if (remote.startsWith(base)) {
      // Text was added at the end while the user was typing: keep both
      handleChange(pendingRef.current + remote.slice(base.length))
    }
    // Otherwise both changed the same text, and what the user is typing wins
  }, [task.notes, handleChange])

  const handleMoveToNotes = async (entry: LocalAiContext) => {
    handleChange([draft, normalizeMarkdown(entry.markdown)].filter(Boolean).join('\n\n'))
    // Saved first, so the text is never only in memory
    saveNow()
    await deleteAiContext(entry.id)
  }

  const handleDeleteContext = async (entry: LocalAiContext) => {
    await deleteAiContext(entry.id)
    addToast('Context deleted', { action: { label: 'Undo', onClick: () => restoreAiContext([entry]) } })
  }

  // Leaving the app or closing the notes must not lose the last words typed
  useEffect(() => {
    const original = originalRef.current
    const ownSaves = ownSavesRef.current
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden') saveNow()
    }
    document.addEventListener('visibilitychange', saveWhenHidden)
    window.addEventListener('pagehide', saveNow)

    return () => {
      document.removeEventListener('visibilitychange', saveWhenHidden)
      window.removeEventListener('pagehide', saveNow)
      const wasCleared = notesToMarkdown(original) !== '' && (pendingRef.current ?? baseRef.current) === ''
      const isOwnChange = pendingRef.current !== null || ownSaves.size > 0
      saveNow()
      if (wasCleared && isOwnChange) {
        const { onSave, addToast } = callbacksRef.current
        addToast('Notes cleared', {
          action: {
            label: 'Undo',
            onClick: () => onSave(notesFromMarkdown(notesToMarkdown(original))),
          },
        })
      }
    }
  }, [saveNow])

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 data-[state=open]:animate-fade-in" />
        <Dialog.Content
          className="fixed bottom-0 left-0 right-0 z-50 flex h-[85dvh] w-full flex-col rounded-t-2xl bg-surface p-4 shadow-lg focus:outline-none data-[state=open]:animate-slide-up sm:p-6 md:bottom-auto md:left-1/2 md:right-auto md:top-1/2 md:h-[min(640px,85dvh)] md:max-w-2xl md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg"
          aria-describedby={undefined}
          // The editor decides whether to take the focus
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            if (draft !== '') (e.currentTarget as HTMLElement).focus()
          }}
          // Capture, because the editor would insert a line break
          onKeyDownCapture={(e) => {
            if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
            e.preventDefault()
            e.stopPropagation()
            onClose()
          }}
        >
          <div className="mb-2 flex items-start gap-3">
            <Dialog.Title className="line-clamp-2 min-w-0 flex-1 break-words font-display text-lg font-semibold text-foreground">
              {task.text}
              <span className="sr-only"> notes</span>
            </Dialog.Title>
            <span role="status" className="mt-1 text-xs text-muted-foreground">
              {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}
            </span>
            <Dialog.Close asChild>
              <button
                type="button"
                className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </Dialog.Close>
          </div>
          <NotesEditor value={draft} onChange={handleChange} />
          <AiContextPanel
            entries={aiContext}
            defaultExpanded={draft === ''}
            onMoveToNotes={handleMoveToNotes}
            onDelete={handleDeleteContext}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
