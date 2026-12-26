import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { EditModeToggle } from './EditModeToggle'

describe('EditModeToggle', () => {
  it('should report whether the task actions are shown', () => {
    const { rerender } = render(<EditModeToggle isEditing={false} onToggle={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Show task actions' })
    expect(button).toHaveAttribute('aria-pressed', 'false')

    rerender(<EditModeToggle isEditing onToggle={vi.fn()} />)
    expect(button).toHaveAttribute('aria-pressed', 'true')
  })

  it('should toggle when clicked', () => {
    const onToggle = vi.fn()
    render(<EditModeToggle isEditing={false} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button'))
    expect(onToggle).toHaveBeenCalledOnce()
  })
})
