import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TimeTrackingButton } from './TimeTrackingButton'

describe('TimeTrackingButton', () => {
  it('should open time tracking when clicked', () => {
    const onClick = vi.fn()
    render(<TimeTrackingButton onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Time tracking' }))
    expect(onClick).toHaveBeenCalledOnce()
  })
})
