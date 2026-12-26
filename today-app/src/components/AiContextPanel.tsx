import { useId, useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { EditorContent, useEditor } from '@tiptap/react'
import ChevronRight from 'lucide-react/dist/esm/icons/chevron-right'
import Sparkles from 'lucide-react/dist/esm/icons/sparkles'
import type { LocalAiContext } from '../lib/db'
import { normalizeMarkdown } from '../lib/notes'
import { baseExtensions } from './notesExtensions'

interface AiContextPanelProps {
  entries: LocalAiContext[]
  /** Start open, for when the user has no notes of their own */
  defaultExpanded: boolean
  onMoveToNotes: (entry: LocalAiContext) => void
  onDelete: (entry: LocalAiContext) => void
}

const ago = (date: string) => formatDistanceToNow(new Date(date), { addSuffix: true })

const ACTION_CLASS =
  'cursor-pointer rounded px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-border hover:text-foreground'

/** What AI tools wrote about the task, below the user's notes and read-only */
export const AiContextPanel = ({ entries, defaultExpanded, onMoveToNotes, onDelete }: AiContextPanelProps) => {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded)
  const contentId = useId()
  if (entries.length === 0) return null

  return (
    <section
      aria-label="AI context"
      className="mt-2 flex max-h-[60%] flex-shrink-0 flex-col overflow-hidden rounded-lg bg-surface-muted"
    >
      <button
        type="button"
        onClick={() => setIsExpanded(prev => !prev)}
        aria-expanded={isExpanded}
        aria-controls={contentId}
        className="flex w-full flex-shrink-0 cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-sm text-muted-foreground hover:text-foreground"
      >
        <Sparkles className="h-4 w-4 flex-shrink-0" strokeWidth={2} />
        <span className="min-w-0 flex-1 truncate">
          Context from {entries.map(entry => entry.source).join(', ')} · {ago(entries[0].updated_at)}
        </span>
        <ChevronRight
          className={`h-4 w-4 flex-shrink-0 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
          strokeWidth={2}
        />
      </button>
      {isExpanded && (
        <div id={contentId} className="min-h-0 divide-y divide-border overflow-y-auto overscroll-contain px-3">
          {entries.map(entry => (
            <article key={entry.id} aria-label={`Context from ${entry.source}`} className="pb-3 pt-1">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {entries.length > 1 && `${entry.source} · ${ago(entry.updated_at)}`}
                </span>
                <button type="button" onClick={() => onMoveToNotes(entry)} className={ACTION_CLASS}>
                  Move to notes
                </button>
                <button type="button" onClick={() => onDelete(entry)} className={ACTION_CLASS}>
                  Delete
                </button>
              </div>
              {/* Keyed by version, so a refresh by the AI shows right away */}
              <MarkdownView key={entry.updated_at} markdown={entry.markdown} />
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

const MarkdownView = ({ markdown }: { markdown: string }) => {
  const editor = useEditor({
    extensions: baseExtensions,
    content: normalizeMarkdown(markdown),
    contentType: 'markdown',
    editable: false,
    editorProps: { attributes: { class: 'notes-content notes-content-readonly text-sm' } },
  })
  return <EditorContent editor={editor} />
}
