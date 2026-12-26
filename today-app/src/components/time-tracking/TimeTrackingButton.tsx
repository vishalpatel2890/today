import Clock from 'lucide-react/dist/esm/icons/clock'

interface TimeTrackingButtonProps {
  onClick: () => void
}

/** Discreet clock above the edit pencil that opens time tracking without the hotkey */
export const TimeTrackingButton = ({ onClick }: TimeTrackingButtonProps) => (
  <button
    type="button"
    onClick={onClick}
    aria-haspopup="dialog"
    aria-label="Time tracking"
    title="Time tracking"
    className="fixed bottom-16 right-5 z-40 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-background text-tertiary transition-colors duration-200 hover:bg-surface-muted hover:text-foreground"
  >
    <Clock className="h-4 w-4" strokeWidth={2} />
  </button>
)
