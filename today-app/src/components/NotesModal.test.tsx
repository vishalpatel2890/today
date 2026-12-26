import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task, TaskNotes } from '../types'
import { ToastContainer } from './Toast'
import { ToastProvider } from '../contexts/ToastContext'
import { notesFromMarkdown } from '../lib/notes'
import { NotesModal } from './NotesModal'

const taskWith = (markdown: string, updatedAt = 'start'): Task => {
  const notes = notesFromMarkdown(markdown)
  return {
    id: '1', text: 'Task', createdAt: '', deferredTo: null, category: null, completedAt: null, sortOrder: 0,
    notes: notes && { ...notes, updatedAt },
  }
}

describe('NotesModal', () => {
  const onSave = vi.fn<(notes: TaskNotes | null) => void>()
  const ui = (task: Task | null) => (
    <ToastProvider>
      {task && <NotesModal task={task} onClose={() => {}} onSave={onSave} />}
      <ToastContainer />
    </ToastProvider>
  )
  const checkbox = (i: number) => screen.getAllByRole('checkbox')[i]
  const lastSaved = () => onSave.mock.lastCall?.[0]?.markdown

  beforeEach(() => {
    vi.useFakeTimers()
    onSave.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it('does not rewrite notes that are only read', () => {
    const { rerender } = render(ui(taskWith('* a\n+ b\n\n| x |\n|---|\n| y |')))
    act(() => vi.advanceTimersByTime(2000))
    rerender(ui(null))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('saves shortly after a change, once', () => {
    render(ui(taskWith('- [ ] a\n- [ ] b')))
    fireEvent.click(checkbox(0))
    fireEvent.click(checkbox(1))
    expect(onSave).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1000))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(lastSaved()).toBe('- [x] a\n- [x] b')
  })

  it('saves pending changes when closed', () => {
    const { rerender } = render(ui(taskWith('- [ ] a')))
    fireEvent.click(checkbox(0))
    rerender(ui(null))
    expect(lastSaved()).toBe('- [x] a')
  })

  it('shows changes made elsewhere', () => {
    const { rerender } = render(ui(taskWith('- [ ] a')))
    rerender(ui(taskWith('- [ ] a\n\nfrom an AI', 'remote')))
    expect(screen.getByText('from an AI')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1000))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('keeps both when text is added elsewhere during an edit', () => {
    const { rerender } = render(ui(taskWith('- [ ] a')))
    fireEvent.click(checkbox(0))
    rerender(ui(taskWith('- [ ] a\n\nfrom an AI', 'remote')))
    expect(screen.getByText('from an AI')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1000))
    expect(lastSaved()).toBe('- [x] a\n\nfrom an AI')
  })

  it('does not link to script URLs', () => {
    render(ui(taskWith('[x](javascript:alert(1)) [y](https://a.b)')))
    expect(screen.getByText('x').closest('a')?.getAttribute('href') ?? '').toBe('')
    expect(screen.getByText('y').closest('a')).toHaveAttribute('href', 'https://a.b')
  })
})
