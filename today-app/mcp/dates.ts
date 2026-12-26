import { addDays, format, isValid, parseISO, startOfDay } from 'date-fns'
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

/** The stored form: the start of that day in local time, or null for no date */
export const toDeferredTo = (value: string): string | null => {
  if (value === 'someday') return null
  const today = startOfDay(new Date())
  if (value === 'today') return today.toISOString()
  if (value === 'tomorrow') return addDays(today, 1).toISOString()
  return parseISO(value).toISOString()
}

export const toDay = (iso: string): string => format(parseISO(iso), 'yyyy-MM-dd')

/** Entries without a real start time begin at midnight, as in the app's manual entry form */
export const spanOnDay = (date: string, duration: number) => {
  const start = startOfDay(parseISO(date))
  return {
    date,
    duration,
    start_time: start.toISOString(),
    end_time: new Date(start.getTime() + duration).toISOString(),
  }
}
