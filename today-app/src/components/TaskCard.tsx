import { memo, useMemo, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import Circle from 'lucide-react/dist/esm/icons/circle'
import CheckCircle2 from 'lucide-react/dist/esm/icons/check-circle-2'
import FileText from 'lucide-react/dist/esm/icons/file-text'
import GripVertical from 'lucide-react/dist/esm/icons/grip-vertical'
import Pencil from 'lucide-react/dist/esm/icons/pencil'
import Trash2 from 'lucide-react/dist/esm/icons/trash-2'
import type { Task, TaskNotes } from '../types'
import type { TaskDragData } from './TaskDndProvider'
import { UpdateModal } from './DeferModal'
import { NotesModal } from './NotesModal'
import { TaskNotesSummary } from './TaskNotesSummary'
import { hasNotes as taskHasNotes } from '../lib/notes'
import { useAiContext } from '../contexts/AiContextContext'
import { useToast } from '../contexts/ToastContext'

interface TaskCardProps {
  task: Task
  /** The displayed list this card belongs to, for drag and drop */
  list: Task[]
  listId: string
  categories: string[]
  badge?: string
  isNew?: boolean
  isDragDisabled?: boolean
  onComplete: (id: string) => void
  onDelete: (id: string) => void
  onUpdate: (id: string, text: string, deferredTo: string | null, category: string | null) => void
  onCreateCategory: (name: string) => void
  onNotesUpdate?: (id: string, notes: TaskNotes | null) => void
}

/** How long the green check shows before the card leaves */
const CHECK_VISIBLE_MS = 180
/** Matches the .task-row transition in index.css */
const LEAVE_MS = 200

const ACTION_CLASS =
  'flex h-9 w-9 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-surface-muted'

/**
 * TaskCard component
 * - Check to complete, double-click for notes
 * - Drag the card with a mouse, or long-press it on touch
 * - The grip (keyboard dragging) and the notes, edit and delete icons show only in edit mode;
 *   see .task-controls in index.css
 */
export const TaskCard = memo(({
  task,
  list,
  listId,
  categories,
  badge,
  isNew = false,
  isDragDisabled = false,
  onComplete,
  onDelete,
  onUpdate,
  onCreateCategory,
  onNotesUpdate,
}: TaskCardProps) => {
  const [isChecked, setIsChecked] = useState(false)
  const [isLeaving, setIsLeaving] = useState(false)
  const [openModal, setOpenModal] = useState<'update' | 'notes' | null>(null)
  const { addToast } = useToast()
  const aiContext = useAiContext(task.id)

  const isBusy = isChecked || isLeaving
  const dragData = useMemo<TaskDragData>(
    () => ({ type: 'task', task, list, listId }),
    [task, list, listId]
  )
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    attributes,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, data: dragData, disabled: isDragDisabled || isBusy })

  const handleComplete = () => {
    if (isBusy) return
    setIsChecked(true)
    setTimeout(() => setIsLeaving(true), CHECK_VISIBLE_MS)
    setTimeout(() => onComplete(task.id), CHECK_VISIBLE_MS + LEAVE_MS)
  }

  const handleDelete = () => {
    if (isBusy) return
    setIsLeaving(true)
    setTimeout(() => onDelete(task.id), LEAVE_MS)
  }

  const handleUpdate = (text: string, deferredTo: string | null, category: string | null) => {
    onUpdate(task.id, text, deferredTo, category)
    addToast('Task updated')
  }

  const handleNotesSave = (notes: TaskNotes | null) => {
    onNotesUpdate?.(task.id, notes)
  }

  /** AC-1.2.1: Double-click opens notes, AC-1.2.3: but not on a button */
  const handleDoubleClick = (e: React.MouseEvent) => {
    if (isBusy || !onNotesUpdate || (e.target as HTMLElement).closest('button')) return
    setOpenModal('notes')
  }

  const hasNotes = taskHasNotes(task.notes) || aiContext.length > 0

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className="task-row"
      data-leaving={isLeaving || undefined}
      data-task-id={task.id}
    >
      <div className="task-row-content">
        <div
          className={`task-card flex items-center gap-2 rounded-lg border bg-surface py-2.5 pl-1.5 pr-2 transition-[border-color,box-shadow,opacity] ${
            isDragging
              ? 'border-dashed border-primary/40 opacity-40'
              : 'border-border hover:border-tertiary hover:shadow-sm'
          } ${isNew ? 'animate-slide-in' : ''} ${isDragDisabled ? '' : 'cursor-grab'}`}
          onDoubleClick={handleDoubleClick}
          onMouseDown={listeners?.onMouseDown as React.MouseEventHandler | undefined}
          onTouchStart={listeners?.onTouchStart as React.TouchEventHandler | undefined}
        >
          <div className="task-controls task-controls-start">
            <div>
              <button
                ref={setActivatorNodeRef}
                type="button"
                {...attributes}
                onKeyDown={listeners?.onKeyDown as React.KeyboardEventHandler | undefined}
                className="flex h-9 w-6 flex-shrink-0 cursor-grab items-center justify-center rounded text-tertiary transition hover:text-foreground"
                aria-label={`Move ${task.text}`}
              >
                <GripVertical className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={handleComplete}
            className="flex h-9 w-9 flex-shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition hover:text-success active:scale-90"
            aria-label="Mark task complete"
            disabled={isBusy}
          >
            {isChecked ? (
              <CheckCircle2 className="animate-check h-5 w-5 text-success" strokeWidth={2} />
            ) : (
              <Circle className="h-5 w-5" strokeWidth={2} />
            )}
          </button>
          <div className="min-w-0 flex-1">
            <span
              className={`block break-words font-body text-base transition-colors ${
                isChecked ? 'text-tertiary line-through' : 'text-foreground'
              }`}
            >
              {task.text}
            </span>
            {onNotesUpdate && hasNotes && (
              <TaskNotesSummary
                notes={task.notes}
                contextSources={aiContext.map(entry => entry.source)}
                onOpen={() => setOpenModal('notes')}
                onChange={handleNotesSave}
              />
            )}
          </div>
          {badge && (
            <span className="flex-shrink-0 rounded bg-surface-muted px-2 py-0.5 text-xs text-muted-foreground">
              {badge}
            </span>
          )}
          <div className="task-controls">
            <div>
              {onNotesUpdate && (
                <button
                  type="button"
                  onClick={() => setOpenModal('notes')}
                  className={`${ACTION_CLASS} hover:text-primary`}
                  aria-label={hasNotes ? 'View notes' : 'Add notes'}
                >
                  <FileText className="h-[18px] w-[18px]" strokeWidth={2} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpenModal('update')}
                className={`${ACTION_CLASS} hover:text-primary`}
                aria-label="Update task"
              >
                <Pencil className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className={`${ACTION_CLASS} hover:text-error`}
                aria-label="Delete task"
              >
                <Trash2 className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Mounted only while open: a dialog per card made long lists slow */}
      {openModal === 'update' && (
        <UpdateModal
          task={task}
          categories={categories}
          isOpen
          onClose={() => setOpenModal(null)}
          onCreateCategory={onCreateCategory}
          onUpdate={handleUpdate}
        />
      )}
      {openModal === 'notes' && (
        <NotesModal
          task={task}
          onClose={() => setOpenModal(null)}
          onSave={handleNotesSave}
        />
      )}
    </li>
  )
})
TaskCard.displayName = 'TaskCard'
