import { tz } from '@date-fns/tz'
import { addDays, constructNow, format, isValid, parseISO, startOfDay } from 'date-fns'
import { z } from 'zod'

const isCalendarDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parseISO(value))

export const daySchema = z.string().refine(isCalendarDay, 'Must be an existing date as YYYY-MM-DD')

/** When a task is due, in the terms the app uses */
export const taskDateSchema = z
  .string()
  .refine(
    value => ['today', 'tomorrow', 'someday'].includes(value) || isCalendarDay(value),
    'Must be "today", "tomorrow", "someday" or an existing date as YYYY-MM-DD'
  )
  .describe('"today", "tomorrow", "someday" (no date) or YYYY-MM-DD')

export const isTimeZone = (value: unknown): value is string => {
  try {
    return typeof value === 'string' && !!new Intl.DateTimeFormat('en', { timeZone: value })
  } catch {
    return false
  }
}

/** Dates in a time zone print with its offset; everything is stored in UTC */
const toUtc = (date: Date) => new Date(date.getTime()).toISOString()

/** Calendar days as the user sees them. The server itself runs in UTC. */
export const createCalendar = (timeZone: string) => {
  const inZone = { in: tz(timeZone) }
  const now = () => constructNow(inZone.in)
  const parse = (value: string) => parseISO(value, inZone)
  const toDay = (iso: string) => format(parse(iso), 'yyyy-MM-dd')

  return {
    timeZone,
    /** Option for date-fns functions, and for the app's functions that use them */
    inZone,
    now,
    parse,
    toDay,
    today: () => format(now(), 'yyyy-MM-dd'),

    /** The stored form of a task date: the start of that day, or null for no date */
    toDeferredTo: (value: string): string | null => {
      if (value === 'someday') return null
      const today = startOfDay(now())
      if (value === 'today') return toUtc(today)
      if (value === 'tomorrow') return toUtc(addDays(today, 1))
      return toUtc(parse(value))
    },

    /** Entries without a real start time begin at midnight, as in the app's manual entry form */
    spanOnDay: (date: string, duration: number) => {
      const start = parse(date).getTime()
      return {
        date,
        duration,
        start_time: new Date(start).toISOString(),
        end_time: new Date(start + duration).toISOString(),
      }
    },
  }
}

export type Calendar = ReturnType<typeof createCalendar>
