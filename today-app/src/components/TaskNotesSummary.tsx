import { useId, useMemo, useState } from 'react'
import CheckSquare from 'lucide-react/dist/esm/icons/check-square'
import ChevronRight from 'lucide-react/dist/esm/icons/chevron-right'
import Sparkles from 'lucide-react/dist/esm/icons/sparkles'
import Square from 'lucide-react/dist/esm/icons/square'
import type { TaskNotes } from '../types'
import { setChecked, summarizeNotes } from '../lib/notes'

interface TaskNotesSummaryProps {
  notes: TaskNotes | null
  /** AI tools that wrote context for the task */
  contextSources: string[]
  onOpen: () => void
  onChange: (notes: TaskNotes | null) => void
}

const NO_NOTES: TaskNotes = { items: [], updatedAt: '' }

/**
 * What a task card shows of its notes: a one-line preview, and checklist progress
 * that expands so entries can be ticked without opening the notes
 */
export const TaskNotesSummary = ({ notes, contextSources, onOpen, onChange }: TaskNotesSummaryProps) => {
  const [isExpanded, setIsExpanded] = useState(false)
  const checklistId = useId()
  const { checklist, preview } = useMemo(() => summarizeNotes(notes ?? NO_NOTES), [notes])
  const doneCount = checklist.filter(entry => entry.checked).length

  if (!checklist.length && !preview && !contextSources.length) return null

  return (
    <div className="mt-0.5 text-sm text-muted-foreground">
      <div className="flex items-center gap-2">
        {checklist.length > 0 && (
          <button
            type="button"
            onClick={() => setIsExpanded(prev => !prev)}
            className="-ml-1 flex flex-shrink-0 cursor-pointer items-center gap-0.5 rounded px-1 py-1 tabular-nums hover:bg-surface-muted hover:text-foreground"
            aria-expanded={isExpanded}
            aria-controls={checklistId}
            aria-label={`Checklist, ${doneCount} of ${checklist.length} done`}
          >
            <ChevronRight
              className={`h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
              strokeWidth={2}
            />
            {doneCount}/{checklist.length}
          </button>
        )}
        {preview && (
          <button
            type="button"
            onClick={onOpen}
            className="min-w-0 flex-1 cursor-pointer truncate py-1 text-left hover:text-foreground"
          >
            {preview}
          </button>
        )}
        {contextSources.length > 0 && (
          <button
            type="button"
            onClick={onOpen}
            className="flex min-w-0 flex-shrink-0 cursor-pointer items-center gap-1 rounded py-1 hover:text-foreground"
            aria-label={`Context from ${contextSources.join(', ')}`}
          >
            <Sparkles className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={2} />
            {!preview && 'AI context'}
          </button>
        )}
      </div>
      {isExpanded && (
        <ul id={checklistId}>
          {checklist.map(({ line, text, checked }) => (
            <li key={line}>
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => onChange(setChecked(notes!, line, !checked))}
                className="flex w-full cursor-pointer items-start gap-2 rounded py-1.5 text-left hover:text-foreground"
              >
                {checked ? (
                  <CheckSquare className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" strokeWidth={2} />
                ) : (
                  <Square className="mt-0.5 h-4 w-4 flex-shrink-0" strokeWidth={2} />
                )}
                <span className={`min-w-0 break-words ${checked ? 'line-through' : 'text-foreground'}`}>
                  {text}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
