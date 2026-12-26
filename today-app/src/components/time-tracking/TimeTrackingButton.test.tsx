import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TimeTrackingButton } from './TimeTrackingButton'

describe('TimeTrackingButton', () => {
  it('should open time tracking when clicked', () => {
    const onClick = vi.fn()
    render(<TimeTrackingButton isTracking={false} onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Time tracking' }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('should show whether a timer is running', () => {
    const { rerender } = render(<TimeTrackingButton isTracking={false} onClick={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Time tracking' })
    expect(button).not.toHaveClass('text-green-700')

    rerender(<TimeTrackingButton isTracking onClick={vi.fn()} />)
    expect(button).toHaveAccessibleName('Time tracking, timer running')
    expect(button).toHaveClass('text-green-700')
  })
})
