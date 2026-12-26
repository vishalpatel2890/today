import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, EMAIL, TIME_ZONE, TOKEN, USER_ID } from './fakeSupabase'
import { createHandler } from './handler'

/* eslint-disable @typescript-eslint/no-explicit-any -- replies are plain JSON */

// Wednesday evening for the user (UTC-7), but already Thursday for a server in UTC
const NOW = new Date('2026-06-18T03:00:00Z')
const TODAY = '2026-06-17'
const midnight = (day: string) => `${day}T07:00:00.000Z`

const ENDPOINT = 'https://today.example/mcp'
const handle = createHandler({ supabaseUrl: 'https://fake.supabase.co', supabaseAnonKey: 'anon' })

let fake: ReturnType<typeof createFakeSupabase>
let client: Client

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult
  const text = (result.content[0] as { text: string }).text
  if (result.isError) throw new Error(text)
  return JSON.parse(text)
}
const add = (text: string, rest = {}) => call('add_task', { text, ...rest })
const listed = async (view: string) => (await call('list_tasks', { view })).tasks.map((t: any) => t.text)

const post = (token?: string) =>
  handle(new Request(ENDPOINT, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: '{}',
  }))

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  fake = createFakeSupabase(3) // small pages, so every list is read in several
  vi.stubGlobal('fetch', fake.fetch)

  client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(ENDPOINT), {
    requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    fetch: async (url, init) => (await handle(new Request(url, init)))!,
  }))
})

afterEach(async () => {
  await client.close()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('access', () => {
  it('points clients without a valid token to the sign-in', async () => {
    for (const token of [undefined, 'wrong']) {
      const response = await post(token)
      expect(response?.status).toBe(401)
      const url = response!.headers.get('WWW-Authenticate')!.match(/resource_metadata="(.+?)"/)![1]
      const metadata = await (await handle(new Request(url)))!.json()
      expect(metadata).toMatchObject({
        resource: ENDPOINT,
        authorization_servers: ['https://fake.supabase.co/auth/v1'],
      })
    }
  })

  it('does not ask for a new sign-in when the auth server is down', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }))
    expect((await post(TOKEN))?.status).toBe(503)
  })

  it('does not offer event streams', async () => {
    const response = await handle(new Request(ENDPOINT, { headers: { Authorization: `Bearer ${TOKEN}` } }))
    expect(response?.status).toBe(405)
  })

  it('leaves other paths to the app', async () => {
    expect(await handle(new Request('https://today.example/oauth/consent'))).toBeNull()
  })

  it('reports the account, in the time zone saved by the app', async () => {
    expect(await call('get_account')).toEqual({ email: EMAIL, today: TODAY, time_zone: TIME_ZONE })
    fake.user.user_metadata = { time_zone: 'Nowhere/Land' }
    expect(await call('get_account')).toMatchObject({ today: '2026-06-18', time_zone: 'UTC', note: expect.any(String) })
  })
})

describe('tasks', () => {
  it('stores new tasks the way the app does', async () => {
    await add('  Write report  ', { category: 'Work' })
    expect(fake.tables.categories).toMatchObject([{ name: 'Work', user_id: USER_ID }])
    expect(fake.tables.tasks).toMatchObject([{
      user_id: USER_ID,
      text: 'Write report',
      deferred_to: midnight(TODAY),
      category: 'Work',
      completed_at: null,
      sort_order: NOW.getTime(),
      notes: null,
    }])
  })

  it('sorts tasks into views by date', async () => {
    await add('today')
    await add('overdue', { date: '2026-06-14' })
    await add('tomorrow', { date: 'tomorrow' })
    await add('later', { date: '2026-06-19' })
    await add('someday', { date: 'someday' })
    expect(await listed('today')).toEqual(['today', 'overdue'])
    expect(await listed('tomorrow')).toEqual(['tomorrow'])
    expect(await listed('deferred')).toEqual(['later', 'someday'])
    expect(await listed('active')).toHaveLength(5)
  })

  it('searches text and notes, and filters by category', async () => {
    await add('Call bank', { category: 'Home' })
    const { id } = await add('Errand')
    await call('add_checklist_items', { id, items: ['the BANK card'] })
    await add('Other')
    expect((await call('list_tasks', { search: 'bank' })).total).toBe(2)
    expect((await call('list_tasks', { category: 'home' })).total).toBe(1)
    expect((await call('list_tasks', { category: null })).total).toBe(2)
  })

  it('changes only the given fields and reuses categories regardless of case', async () => {
    const { id } = await add('Task', { category: 'Work' })
    await call('add_checklist_items', { id, items: ['keep'] })
    expect(await call('update_task', { id, date: 'someday' })).toMatchObject({
      text: 'Task', view: 'deferred', date: null, category: 'Work', notes: '- [ ] keep',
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
    expect(fake.tables).toEqual({ tasks: [], categories: [], time_entries: [], active_timers: [], task_context: [] })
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

  describe('notes', () => {
    const setNotes = (notes: unknown) => { fake.tables.tasks[0].notes = notes }
    const saved = () => fake.tables.tasks[0].notes as any
    let id: string
    beforeEach(async () => { id = (await add('Task')).id })

    it('adds checklist items at the end, whatever the notes look like', async () => {
      const add = (...items: string[]) => call('add_checklist_items', { id, items })
      expect((await add(' one\n more ', '', '- [ ] two')).notes).toBe('- [ ] one more\n- [ ] two')
      expect((await add('three')).notes).toBe('- [ ] one more\n- [ ] two\n- [ ] three')
      expect(saved()).toMatchObject({ items: [{ type: 'checklist' }, {}, {}], updatedAt: NOW.toISOString() })

      const plan = '## Plan\n\n| a |\n| --- |\n| b |'
      setNotes({ markdown: plan, items: [], updatedAt: '' })
      expect((await add('one')).notes).toBe(`${plan}\n\n- [ ] one`)

      // From app versions without Markdown
      setNotes({ items: [{ id: 'old', type: 'text', value: 'Buy milk' }], updatedAt: '' })
      expect((await add('one')).notes).toBe('Buy milk\n\n- [ ] one')

      await expect(add(' ', '[ ] ')).rejects.toThrow('empty')
    })

    it('checks items without changing the rest', async () => {
      const plan = '## Plan\n\n- [ ] **one**\n- [ ] two\n\nend'
      setNotes({
        markdown: plan, updatedAt: '',
        items: ['one', 'two'].map(value => ({ id: value, type: 'checklist', value, checked: false })),
      })
      await call('check_item', { id, item_id: 'two' })
      expect(await call('check_item', { id, item_id: 'one' })).toMatchObject({ notes: plan.replaceAll('[ ]', '[x]') })
      await expect(call('check_item', { id, item_id: 'nope' })).rejects.toThrow('no checklist item')
    })

    it('starts over when the user saves in between', async () => {
      let edits = 1
      let version = 0
      vi.stubGlobal('fetch', async (input: RequestInfo, init?: RequestInit) => {
        if (init?.method === 'PATCH' && edits-- > 0) {
          Object.assign(fake.tables.tasks[0], { updated_at: `edit ${version++}`, notes: { markdown: 'typed', items: [], updatedAt: '' } })
        }
        return fake.fetch(input, init)
      })
      expect((await call('add_checklist_items', { id, items: ['one'] })).notes).toBe('typed\n\n- [ ] one')

      edits = Infinity
      await expect(call('add_checklist_items', { id, items: ['two'] })).rejects.toThrow('try again')
      expect(saved().markdown).toBe('typed')
    })

    it('keeps one context entry per app, apart from the notes', async () => {
      await call('set_task_context', { id, markdown: 'first' })
      await call('set_task_context', { id, markdown: 'second' })
      fake.app.name = 'Other tool'
      await call('set_task_context', { id, markdown: 'theirs' })

      const task = await call('get_task', { id })
      expect(task.notes).toBeNull()
      expect(task.ai_context).toMatchObject([
        { source: 'Other tool', markdown: 'theirs' },
        { source: 'Claude', markdown: 'second' },
      ])
      expect(fake.tables.task_context).toMatchObject([{ user_id: USER_ID, task_id: id }, { user_id: USER_ID }])

      fake.app.name = null
      expect((await call('set_task_context', { id, markdown: 'x' })).saved.source).toBe('AI assistant')
      await expect(call('set_task_context', { id, markdown: ' ' })).rejects.toThrow()
    })

    it("refuses another user's task", async () => {
      fake.tables.tasks[0].user_id = 'someone-else'
      await expect(call('set_task_context', { id, markdown: 'x' })).rejects.toThrow('no task')
      await expect(call('add_checklist_items', { id, items: ['x'] })).rejects.toThrow('no task')
      expect(saved()).toBeNull()
      expect(fake.tables.task_context).toEqual([])
    })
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
    expect(await call('stop_timer')).toMatchObject({ saved: { task_id: id, minutes: 90, date: TODAY } })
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

  it('explains a missing timer table, and works without it otherwise', async () => {
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) =>
      String(args[0]).includes('active_timers')
        ? Response.json({ code: 'PGRST205', message: 'Could not find the table' }, { status: 404 })
        : fake.fetch(...args))
    await expect(call('get_timer')).rejects.toThrow('migration')
    expect((await call('list_time_entries')).total).toBe(0)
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
    expect(saved).toMatchObject({ start_time: midnight('2026-06-15'), minutes: 30 })
    await expect(call('add_time_entry', { task_id: task.id, minutes: 30, date: '2026-06-18' })).rejects.toThrow('future')

    const { id } = saved
    expect(await call('update_time_entry', { id, minutes: 45 })).toMatchObject({
      minutes: 45, date: '2026-06-15', end_time: '2026-06-15T07:45:00.000Z',
    })
    expect(await call('update_time_entry', { id, task_id: other.id, date: '2026-06-16' })).toMatchObject({
      task_name: 'Other', date: '2026-06-16', minutes: 45, start_time: midnight('2026-06-16'),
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
