import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { addDays, format, startOfDay, subDays } from 'date-fns'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTodayClient, sendCode, signOut, verifyCode, type TodayClient } from './account'
import { createFakeSupabase, EMAIL, OTP, USER_ID } from './fakeSupabase'
import { createFileStore } from './files'
import { createServer } from './server'

/* eslint-disable @typescript-eslint/no-explicit-any -- replies are plain JSON */

const day = (date: Date) => format(date, 'yyyy-MM-dd')
const NOW = new Date(2026, 5, 17, 14, 0) // a Wednesday

let dir: string
let fake: ReturnType<typeof createFakeSupabase>
let supabase: TodayClient
let client: Client

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult
  const text = (result.content[0] as { text: string }).text
  if (result.isError) throw new Error(text)
  return JSON.parse(text)
}
const add = (text: string, rest = {}) => call('add_task', { text, ...rest })
const listed = async (view: string) => (await call('list_tasks', { view })).tasks.map((t: any) => t.text)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  dir = mkdtempSync(join(tmpdir(), 'today-mcp-'))
  fake = createFakeSupabase(3) // small pages, so every list is read in several
  vi.stubGlobal('fetch', fake.fetch)

  const files = createFileStore(join(dir, 'data'))
  supabase = createTodayClient('https://fake.supabase.co', 'anon', files)
  await verifyCode(supabase, EMAIL, OTP)

  client = new Client({ name: 'test', version: '1' })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await Promise.all([createServer(supabase, files).connect(serverSide), client.connect(clientSide)])
})

afterEach(async () => {
  await client.close()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('account', () => {
  it('reports the signed-in account', async () => {
    expect(await call('get_account')).toMatchObject({ email: EMAIL, today: '2026-06-17' })
  })

  it('keeps the session private to the user', () => {
    expect(statSync(join(dir, 'data', 'session.json')).mode & 0o777).toBe(0o600)
  })

  it('signs out only here, and then explains how to sign in instead of showing no tasks', async () => {
    await signOut(supabase)
    expect(fake.requests.at(-1)).toContain('scope=local')
    await expect(call('list_tasks')).rejects.toThrow('mcp:login')
  })

  it('does not create accounts for unknown emails', async () => {
    await expect(sendCode(supabase, 'other@example.com')).rejects.toThrow('no Today account')
  })
})

describe('tasks', () => {
  it('stores new tasks the way the app does', async () => {
    await add('  Write report  ', { category: 'Work', notes: '- one\n[ ] two\n\nhttps://www.github.com/x' })
    expect(fake.tables.categories).toMatchObject([{ name: 'Work', user_id: USER_ID }])
    expect(fake.tables.tasks).toMatchObject([{
      user_id: USER_ID,
      text: 'Write report',
      deferred_to: startOfDay(NOW).toISOString(),
      category: 'Work',
      completed_at: null,
      sort_order: NOW.getTime(),
      notes: { items: [
        { type: 'bullet', value: 'one' },
        { type: 'checklist', value: 'two', checked: false },
        { type: 'link', label: 'Github' },
      ] },
    }])
  })

  it('sorts tasks into views by date', async () => {
    await add('today')
    await add('overdue', { date: day(subDays(NOW, 3)) })
    await add('tomorrow', { date: 'tomorrow' })
    await add('later', { date: day(addDays(NOW, 5)) })
    await add('someday', { date: 'someday' })
    expect(await listed('today')).toEqual(['today', 'overdue'])
    expect(await listed('tomorrow')).toEqual(['tomorrow'])
    expect(await listed('deferred')).toEqual(['later', 'someday'])
    expect(await listed('active')).toHaveLength(5)
  })

  it('searches text and notes, and filters by category', async () => {
    await add('Call bank', { category: 'Home' })
    await add('Errand', { notes: 'the BANK card' })
    await add('Other')
    expect((await call('list_tasks', { search: 'bank' })).total).toBe(2)
    expect((await call('list_tasks', { category: 'home' })).total).toBe(1)
    expect((await call('list_tasks', { category: null })).total).toBe(2)
  })

  it('changes only the given fields and reuses categories regardless of case', async () => {
    const { id } = await add('Task', { category: 'Work', notes: 'keep' })
    expect(await call('update_task', { id, date: 'someday' })).toMatchObject({
      text: 'Task', view: 'deferred', date: null, category: 'Work', notes: 'keep',
    })
    expect(await call('update_task', { id, category: 'wORK', text: 'New' })).toMatchObject({ category: 'Work', text: 'New' })
    expect(await call('update_task', { id, category: null })).toMatchObject({ category: null })
    expect(fake.tables.categories).toHaveLength(1)
    await expect(call('update_task', { id })).rejects.toThrow('Nothing to change')
  })

  it('rejects bad input and unknown ids without writing', async () => {
    const id = crypto.randomUUID()
    await expect(add('x', { date: '2026-02-30' })).rejects.toThrow('existing date')
    await expect(add('   ')).rejects.toThrow()
    await expect(call('update_task', { id, category: 'New' })).rejects.toThrow('no task with id')
    await expect(call('delete_task', { id })).rejects.toThrow('no task with id')
    expect(fake.tables).toEqual({ tasks: [], categories: [], time_entries: [] })
  })

  it("never touches another user's rows", async () => {
    const { id } = await add('Mine')
    fake.tables.tasks[0].user_id = 'someone-else'
    await expect(call('complete_task', { id })).rejects.toThrow('no task with id')
    await expect(call('delete_task', { id })).rejects.toThrow('no task with id')
    expect(await listed('active')).toEqual([])
  })

  it('completes and restores', async () => {
    const { id } = await add('Task', { date: 'someday' })
    await call('complete_task', { id })
    expect(await listed('active')).toEqual([])
    expect(await listed('completed')).toEqual(['Task'])
    expect(await call('restore_task', { id, keep_date: true })).toMatchObject({ view: 'deferred' })
    await expect(call('restore_task', { id })).rejects.toThrow('not completed')
    await call('complete_task', { id })
    expect(await call('restore_task', { id })).toMatchObject({ view: 'today' })
  })

  it('deletes', async () => {
    const { id } = await add('Task')
    expect(await call('delete_task', { id })).toMatchObject({ deleted: { text: 'Task' } })
    expect(fake.tables.tasks).toEqual([])
  })

  it('reorders within the displayed list only', async () => {
    const ids: string[] = []
    for (const text of ['a', 'b', 'c', 'd']) ids.push((await add(text)).id)
    await add('elsewhere', { date: 'tomorrow' })

    await call('reorder_task', { id: ids[3], position: 1 })
    expect(await listed('today')).toEqual(['d', 'a', 'b', 'c'])
    // Neighbours one apart, so this renumbers the list
    const { order } = await call('reorder_task', { id: ids[0], position: 3 })
    expect(order.map((t: any) => t.text)).toEqual(['d', 'b', 'a', 'c'])
    expect(await listed('today')).toEqual(['d', 'b', 'a', 'c'])
    await call('reorder_task', { id: ids[3], position: 99 })
    expect(await listed('today')).toEqual(['b', 'a', 'c', 'd'])
  })

  it('edits notes and checklist items', async () => {
    const { id } = await add('Task')
    const { checklist } = await call('set_notes', { id, notes: '[ ] one\n[x] two' })
    expect(await call('check_item', { id, item_id: checklist[0].item_id })).toMatchObject({ notes: '[x] one\n[x] two' })
    await expect(call('check_item', { id, item_id: 'nope' })).rejects.toThrow('no checklist item')
    await call('set_notes', { id, notes: '' })
    expect(fake.tables.tasks[0].notes).toBeNull()
  })

  it('adds and lists categories', async () => {
    expect(await call('add_category', { name: 'Home' })).toEqual({ name: 'Home', created: true })
    expect(await call('add_category', { name: 'HOME' })).toEqual({ name: 'Home', created: false })
    expect(await call('list_categories')).toEqual({ categories: ['Home'] })
  })
})

describe('time tracking', () => {
  it('saves the timer as a time entry', async () => {
    const { id } = await add('Task')
    await call('start_timer', { task_id: id })
    await expect(call('start_timer', { task_id: id })).rejects.toThrow('already running on "Task"')
    vi.setSystemTime(new Date(NOW.getTime() + 90 * 60_000))
    expect(await call('get_timer')).toMatchObject({ running: true, elapsed: '1h 30m' })
    expect(await call('stop_timer')).toMatchObject({ saved: { task_id: id, minutes: 90, date: '2026-06-17' } })
    expect(await call('get_timer')).toEqual({ running: false })
    await expect(call('stop_timer')).rejects.toThrow('No timer')
  })

  it('keeps the timer when saving fails, and does not save it twice', async () => {
    const { id } = await add('Task')
    await call('start_timer', { task_id: id })

    // The entry is saved, but the response gets lost
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const response = await fake.fetch(...args)
      if (String(args[0]).includes('time_entries')) throw new TypeError('network down')
      return response
    })
    await expect(call('stop_timer')).rejects.toThrow()
    vi.stubGlobal('fetch', fake.fetch)
    await call('stop_timer')
    expect(fake.tables.time_entries).toHaveLength(1)
    expect(await call('get_timer')).toEqual({ running: false })
  })

  it('saves the timer of a task that was deleted meanwhile', async () => {
    const { id } = await add('Gone')
    await call('start_timer', { task_id: id })
    await call('delete_task', { id })
    expect(await call('stop_timer')).toMatchObject({ saved: { task_id: null, task_name: 'Gone' } })
  })

  it('adds, edits and deletes entries', async () => {
    const task = await add('Task')
    const other = await add('Other')
    const { saved } = await call('add_time_entry', { task_id: task.id, minutes: 30, date: '2026-06-15' })
    expect(saved).toMatchObject({ start_time: new Date(2026, 5, 15).toISOString(), minutes: 30 })
    await expect(call('add_time_entry', { task_id: task.id, minutes: 30, date: '2026-06-18' })).rejects.toThrow('future')

    const { id } = saved
    expect(await call('update_time_entry', { id, minutes: 45 })).toMatchObject({
      minutes: 45, date: '2026-06-15', end_time: new Date(2026, 5, 15, 0, 45).toISOString(),
    })
    expect(await call('update_time_entry', { id, task_id: other.id, date: '2026-06-16' })).toMatchObject({
      task_name: 'Other', date: '2026-06-16', minutes: 45, start_time: new Date(2026, 5, 16).toISOString(),
    })
    await call('delete_time_entry', { id })
    expect((await call('list_time_entries')).total).toBe(0)
  })

  it('filters entries and insights', async () => {
    const work = await add('Report', { category: 'Work' })
    const home = await add('Dishes')
    await call('add_time_entry', { task_id: work.id, minutes: 60 })
    await call('add_time_entry', { task_id: work.id, minutes: 30, date: '2026-06-15' })
    await call('add_time_entry', { task_id: home.id, minutes: 15 })
    await call('add_time_entry', { task_id: home.id, minutes: 10, date: '2026-05-01' })

    expect((await call('list_time_entries', { period: 'today' })).total).toBe(2)
    expect((await call('list_time_entries', { period: 'all' })).total).toBe(4)
    expect((await call('list_time_entries', { from: '2026-05-01', to: '2026-06-15' })).total).toBe(2)
    await expect(call('list_time_entries', { from: '2026-06-15', to: '2026-05-01' })).rejects.toThrow('after')

    expect(await call('get_time_insights')).toMatchObject({
      total: '1h 45m',
      average_per_day: '52m',
      by_task: [{ task_name: 'Report', duration: '1h 30m' }, { task_name: 'Dishes', duration: '15m' }],
      by_date: [{ date: '2026-06-15', duration: '30m' }, { date: '2026-06-17', duration: '1h 15m' }],
    })
    expect(await call('get_time_insights', { period: 'all', category: 'work' })).toMatchObject({ total: '1h 30m' })
    expect(await call('get_time_insights', { period: 'all', task_ids: [home.id] })).toMatchObject({ total: '25m' })
  })
})
