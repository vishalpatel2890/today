import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { TaskList } from './TaskList'
import { TaskDndProvider } from './TaskDndProvider'
import type { Task } from '../types'
import { ToastProvider } from '../contexts/ToastContext'

// Helper to wrap components with required providers
const renderWithProviders = (ui: React.ReactElement) => {
  return render(
    <ToastProvider>
      {ui}
    </ToastProvider>
  )
}

// Mock tasks with sortOrder for testing
const createMockTasks = (): Task[] => [
  {
    id: 'task-1',
    text: 'First task',
    createdAt: '2026-01-20T10:00:00.000Z',
    deferredTo: '2026-01-20T00:00:00.000Z',
    category: null,
    completedAt: null,
    notes: null,
    sortOrder: 1000,
  },
  {
    id: 'task-2',
    text: 'Second task',
    createdAt: '2026-01-20T10:01:00.000Z',
    deferredTo: '2026-01-20T00:00:00.000Z',
    category: null,
    completedAt: null,
    notes: null,
    sortOrder: 2000,
  },
  {
    id: 'task-3',
    text: 'Third task',
    createdAt: '2026-01-20T10:02:00.000Z',
    deferredTo: '2026-01-20T00:00:00.000Z',
    category: null,
    completedAt: null,
    notes: null,
    sortOrder: 3000,
  },
]

describe('TaskList', () => {
  const mockOnComplete = vi.fn()
  const mockOnDelete = vi.fn()
  const mockOnUpdate = vi.fn()
  const mockOnCreateCategory = vi.fn()
  const mockOnReorder = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('rendering', () => {
    it('should render tasks in sortOrder', () => {
      const tasks = createMockTasks()

      renderWithProviders(
        <TaskList
          listId="today"
          tasks={tasks}
          categories={[]}
          onComplete={mockOnComplete}
          onDelete={mockOnDelete}
          onUpdate={mockOnUpdate}
          onCreateCategory={mockOnCreateCategory}
        />
      )

      const taskElements = screen.getAllByText(/task$/i)
      expect(taskElements).toHaveLength(3)

      // Verify order matches sortOrder
      expect(taskElements[0]).toHaveTextContent('First task')
      expect(taskElements[1]).toHaveTextContent('Second task')
      expect(taskElements[2]).toHaveTextContent('Third task')
    })

    it('should sort tasks by sortOrder regardless of array order', () => {
      // Create tasks in reverse order
      const tasks: Task[] = [
        {
          id: 'task-3',
          text: 'Third task',
          createdAt: '2026-01-20T10:02:00.000Z',
          deferredTo: '2026-01-20T00:00:00.000Z',
          category: null,
          completedAt: null,
          notes: null,
          sortOrder: 3000,
        },
        {
          id: 'task-1',
          text: 'First task',
          createdAt: '2026-01-20T10:00:00.000Z',
          deferredTo: '2026-01-20T00:00:00.000Z',
          category: null,
          completedAt: null,
          notes: null,
          sortOrder: 1000,
        },
        {
          id: 'task-2',
          text: 'Second task',
          createdAt: '2026-01-20T10:01:00.000Z',
          deferredTo: '2026-01-20T00:00:00.000Z',
          category: null,
          completedAt: null,
          notes: null,
          sortOrder: 2000,
        },
      ]

      renderWithProviders(
        <TaskList
          listId="today"
          tasks={tasks}
          categories={[]}
          onComplete={mockOnComplete}
          onDelete={mockOnDelete}
          onUpdate={mockOnUpdate}
          onCreateCategory={mockOnCreateCategory}
        />
      )

      const taskElements = screen.getAllByText(/task$/i)

      // Should still be sorted by sortOrder
      expect(taskElements[0]).toHaveTextContent('First task')
      expect(taskElements[1]).toHaveTextContent('Second task')
      expect(taskElements[2]).toHaveTextContent('Third task')
    })
  })

  describe('drag and drop', () => {
    const ROW_HEIGHT = 60

    // jsdom has no layout: give each row a position so drops can be resolved
    beforeEach(() => {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const rows = [...document.querySelectorAll('[data-task-id]')]
        const row = this.closest('[data-task-id]')
        // Anything else is the drag overlay, which starts out on top of the third row
        const top = (row ? rows.indexOf(row) : 2) * ROW_HEIGHT
        return new DOMRect(0, top, 300, ROW_HEIGHT)
      })
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    const renderList = () =>
      renderWithProviders(
        <TaskDndProvider
          onReorder={mockOnReorder}
          onMoveToTab={vi.fn()}
          onMoveToCategory={vi.fn()}
        >
          <TaskList
            listId="today"
            tasks={createMockTasks()}
            categories={[]}
            onComplete={mockOnComplete}
            onDelete={mockOnDelete}
            onUpdate={mockOnUpdate}
            onCreateCategory={mockOnCreateCategory}
          />
        </TaskDndProvider>
      )

    it('should reorder when a card is dragged with the mouse', async () => {
      renderList()
      const third = screen.getByText('Third task')

      fireEvent.mouseDown(third, { button: 0, clientX: 50, clientY: 150 })
      fireEvent.mouseMove(document, { clientX: 50, clientY: 140 })
      await screen.findAllByText('Third task').then(found => expect(found).toHaveLength(2))
      fireEvent.mouseMove(document, { clientX: 50, clientY: 90 })
      await new Promise(resolve => setTimeout(resolve, 50))
      fireEvent.mouseUp(document, { clientX: 50, clientY: 90 })

      await waitFor(() =>
        expect(mockOnReorder).toHaveBeenCalledWith([{ id: 'task-3', sortOrder: 1500 }])
      )
    })

    it('should not start a drag from a plain click', () => {
      renderList()
      const first = screen.getByText('First task')

      fireEvent.mouseDown(first, { button: 0, clientX: 50, clientY: 30 })
      fireEvent.mouseUp(document, { clientX: 50, clientY: 30 })

      expect(screen.getAllByText('First task')).toHaveLength(1)
      expect(mockOnReorder).not.toHaveBeenCalled()
    })

    it('should offer a labelled handle for keyboard users', () => {
      renderList()
      expect(screen.getByRole('button', { name: 'Move First task' })).toBeInTheDocument()
    })
  })
})
