import { useEffect, useState } from 'react'
import { addDays, startOfDay } from 'date-fns'

/**
 * The start of the current day (ms), updating when the date changes.
 * Keeps an app that stays open overnight from showing yesterday's lists.
 */
export const useCurrentDay = (): number => {
  const [day, setDay] = useState(() => startOfDay(new Date()).getTime())

  useEffect(() => {
    const update = () => setDay(startOfDay(new Date()).getTime())

    const untilMidnight = addDays(day, 1).getTime() - Date.now()
    const timer = setTimeout(update, untilMidnight + 100)
    // Timers pause while the device sleeps, so also check on return
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)

    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
    }
  }, [day])

  return day
}
