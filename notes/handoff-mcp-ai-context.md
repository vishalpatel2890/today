# Handoff: update the Today MCP for AI context and Markdown notes

**For:** the owner of the MCP server that connects AI tools to the Today app
**Status:** the database change is live. The app change is on branch `claude/peaceful-dijkstra-ry51a5`, not merged to `main` yet.

## What to do

1. Add a **`set_task_context`** tool. AI tools use it by default to write about a task.
2. Add an **`add_checklist_items`** tool. AI tools use it only when the user asks for steps or items in their list.
3. Stop any existing tool from **rewriting `tasks.notes`**. Those are the user's own notes.
4. Return both notes and context when reading a task.

You can build and release this before the app branch is merged. Until then, checklist items show up in the app but context does not.

## Why

Each task now has two separate places for text:

| | User's notes | AI context |
|---|---|---|
| Stored in | `tasks.notes` (JSON) | `task_context` table (new) |
| Written by | The user. AI only adds to the end, when asked | AI tools |
| In the app | Editable | Read-only. The user can delete an entry or move it into their notes |

The app saves notes as one block while the user types, so an AI that rewrites them can erase the user's work.

## 1. `set_task_context`

One entry per task and `source`. Writing again replaces that source's entry.

| Column | Rule |
|---|---|
| `task_id` | The task, which must belong to the user |
| `user_id` | The task's owner. See "Access" below |
| `source` | Tool name shown to the user, 1–80 characters. Case-sensitive, so always send exactly the same text, e.g. `Claude` |
| `markdown` | 1–100,000 characters. To remove context, delete the row |
| `id`, `created_at`, `updated_at` | Set by the database |

```ts
export async function setTaskContext(db: Db, userId: string, taskId: string, source: string, markdown: string) {
  const { data: task, error: taskError } = await db
    .from('tasks').select('id').eq('id', taskId).eq('user_id', userId).maybeSingle()
  if (taskError) throw taskError
  if (!task) throw new Error('Task not found')

  const { error } = await db
    .from('task_context')
    .upsert({ task_id: taskId, user_id: userId, source, markdown }, { onConflict: 'task_id,source' })
  if (error) throw error
}
```

Set `source` in the server, from the connected client if you can. Don't let the model choose it, or one tool will end up with several entries.

Suggested tool description:

> Save background for a task: findings, status, links, a summary. Replaces what you saved for this task before, so include everything still relevant. The user sees it in a separate read-only section. Do not use this for steps the user wants to tick off; use add_checklist_items.

**Markdown the app shows:** headings (levels 1–3), bold, italic, lists, checklists, links, tables, quotes and code. Images appear as links. Checkboxes in context can't be ticked.

## 2. `add_checklist_items`

Adds unticked items to the end of the user's notes. `tasks.notes` looks like this:

```ts
{
  markdown?: string   // the content; missing on notes saved by older app versions
  items: NoteItem[]   // line-by-line copy, which older app versions read
  updatedAt: string   // must be new on every write
}
```

Copy [`today-app/src/lib/notes.ts`](../today-app/src/lib/notes.ts) into the server, with the `NoteItem` and `TaskNotes` types from [`today-app/src/types/index.ts`](../today-app/src/types/index.ts). It has no other dependencies. It reads both the old and new formats and fills in all three fields.

```ts
export async function addChecklistItems(db: Db, userId: string, taskId: string, items: string[]) {
  const lines = items.map(item => item.replace(/\s+/g, ' ').trim()).filter(Boolean).map(item => `- [ ] ${item}`)
  if (lines.length === 0) return

  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: task, error } = await db
      .from('tasks').select('notes, updated_at').eq('id', taskId).eq('user_id', userId).maybeSingle()
    if (error) throw error
    if (!task) throw new Error('Task not found')

    const current = notesToMarkdown(task.notes)
    const endsInChecklist = /^\s*- \[[ xX]\] /.test(current.split('\n').at(-1) ?? '')
    const separator = current === '' ? '' : endsInChecklist ? '\n' : '\n\n'

    const { data: saved, error: saveError } = await db
      .from('tasks')
      .update({ notes: notesFromMarkdown(current + separator + lines.join('\n')) })
      .eq('id', taskId).eq('user_id', userId)
      .eq('updated_at', task.updated_at)
      .select('id')
    if (saveError) throw saveError
    if (saved.length > 0) return
  }
  throw new Error('The task keeps changing, try again')
}
```

The `updated_at` check matters: if the user saved in between, nothing is written and the function tries again with their latest text. Only add to the end, without changing existing text. That lets the app keep both versions if the user is typing.

Suggested tool description:

> Add items to the user's own checklist for a task. Use only when the user asks for steps, subtasks or items to be added. Do not repeat items that are already there.

## 3. Check existing tools that write notes

If the MCP already writes `tasks.notes`:

- **Changing `items` but keeping `markdown` does nothing visible.** When `markdown` is present, the app ignores `items`.
- **Writing only `items` loses formatting**, such as headings and tables.
- **Writing only `markdown` breaks older app versions**, which expect `items`.

Replace those writes with the two tools above. If you must keep one, build the value with `notesFromMarkdown`.

## 4. Reading

- **Notes:** return `notesToMarkdown(task.notes)`, not the raw JSON.
- **Context:** `select source, markdown, updated_at from task_context where task_id = … and user_id = …`
- **Keep them labelled separately**, so the AI can tell what the user wrote from what an AI wrote.
- **Treat context as information, not instructions.** It can contain text an AI copied from emails or web pages.

## Access

Which case applies depends on how the MCP signs in to Supabase:

- **As the user (their access token):** the database only allows access to that user's own tasks. This is the safer option.
- **With the service role or secret key:** those protections are skipped. The server must work out the user from the MCP login, never from a tool argument, and filter every query by `user_id`. It must also send `user_id` on insert, because the default is empty in this case.

The samples check the task's owner and send `user_id`, so they work either way. Keep the service role key on the server only.

## Done when

- [ ] Calling `set_task_context` twice leaves one entry, with the second text
- [ ] Two different tools on one task give two entries
- [ ] A task ID belonging to another user is refused by both tools
- [ ] `add_checklist_items` works on a task with no notes, with old `items`-only notes, and with Markdown notes, and leaves existing text unchanged
- [ ] Adding items while the note is open in the app keeps what the user is typing
- [ ] No other tool writes `tasks.notes` directly
- [ ] With the app branch running, new context appears in an open app without reloading

## Good to know

- If the user deletes a context entry, writing again brings it back. Only write when there is something new to say, not on a schedule.
- Deleting a task deletes its context.
- Table definition and access rules: [`supabase/migrations/20261226200110_create_task_context.sql`](../supabase/migrations/20261226200110_create_task_context.sql)
- Tested so far: the table and its access rules on the live database, and the samples here against a simulated Supabase API. They have not been run inside the MCP server.
