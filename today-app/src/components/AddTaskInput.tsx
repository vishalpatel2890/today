import { useState, type FormEvent } from 'react'
import Plus from 'lucide-react/dist/esm/icons/plus'

interface AddTaskInputProps {
  onAddTask: (text: string) => void
}

/**
 * Quick add task input component
 * Submits on Enter or with the add button, validates non-empty input
 * Source: Story 2.2, notes/ux-design-specification.md
 */
export const AddTaskInput = ({ onAddTask }: AddTaskInputProps) => {
  const [value, setValue] = useState('')
  const text = value.trim()

  // A form (rather than a key handler) ignores the Enter that confirms IME input
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!text) return
    onAddTask(text)
    setValue('')
  }

  return (
    <form onSubmit={handleSubmit} className="relative">
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Add a task..."
        aria-label="Add a task"
        enterKeyHint="done"
        className="w-full rounded-lg border-2 border-dashed border-border bg-surface p-4 pr-14 font-body text-base text-foreground transition-colors placeholder:text-muted-foreground hover:border-muted-foreground focus:border-solid focus:border-foreground focus:outline-none"
      />
      {text && (
        <button
          type="submit"
          // Keep focus in the input so several tasks can be added in a row
          onMouseDown={(e) => e.preventDefault()}
          className="absolute right-3 top-1/2 -mt-[18px] flex h-9 w-9 items-center justify-center rounded-md bg-primary text-white transition-colors hover:bg-primary-hover"
          aria-label="Add task"
        >
          <Plus className="h-5 w-5" />
        </button>
      )}
    </form>
  )
}
