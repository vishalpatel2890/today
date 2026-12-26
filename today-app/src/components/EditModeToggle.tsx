import Pencil from 'lucide-react/dist/esm/icons/pencil'

interface EditModeToggleProps {
  isEditing: boolean
  onToggle: () => void
}

/**
 * Discreet pencil in the bottom-right corner that shows or hides the task icons.
 * The icons themselves are revealed by .task-controls in index.css.
 */
export const EditModeToggle = ({ isEditing, onToggle }: EditModeToggleProps) => (
  <button
    type="button"
    onClick={onToggle}
    aria-pressed={isEditing}
    aria-label="Show task actions"
    className={`fixed bottom-5 right-5 z-40 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors duration-200 ${
      isEditing
        ? 'bg-primary text-white hover:bg-primary-hover'
        : 'bg-background text-tertiary hover:bg-surface-muted hover:text-foreground'
    }`}
  >
    <Pencil className="h-4 w-4" strokeWidth={2} />
  </button>
)
