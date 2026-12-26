import Clock from 'lucide-react/dist/esm/icons/clock'

interface TimeTrackingButtonProps {
  /** Whether a timer is running, which turns the clock green */
  isTracking: boolean
  onClick: () => void
}

/** Discreet clock above the edit pencil that opens time tracking without the hotkey */
export const TimeTrackingButton = ({ isTracking, onClick }: TimeTrackingButtonProps) => (
  <button
    type="button"
    onClick={onClick}
    aria-haspopup="dialog"
    aria-label={isTracking ? 'Time tracking, timer running' : 'Time tracking'}
    title={isTracking ? 'Timer running' : 'Time tracking'}
    className={`fixed bottom-16 right-5 z-40 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors duration-200 ${
      isTracking
        ? 'bg-success-bg text-green-700 hover:bg-green-100'
        : 'bg-background text-tertiary hover:bg-surface-muted hover:text-foreground'
    }`}
  >
    <Clock className="h-4 w-4" strokeWidth={2} />
  </button>
)
