# Handoff: update the Today MCP for AI context and Markdown notes

**For:** the owner of the MCP server in `today-app/mcp`
**Status:** the database change is live. The app change and the note-format fixes below are in pull request #4, not merged to `main` yet. Start from that branch, or from `main` once it is merged.

## Already done in pull request #4

`add_task`, `get_task`, `list_tasks`, `set_notes` and `check_item` read and write the new Markdown notes. `check_item` keeps item ids valid between calls.

## What to do

1. Add a **`set_task_context`** tool. AI tools use it by default to write about a task.
2. Add an **`add_checklist_items`** tool. AI tools use it only when the user asks for steps or items in their list.
3. Decide what happens to **`set_notes`**. It replaces all of the user's notes, and can erase what they typed since the last read.
4. Return the context, labelled separately, from `get_task`.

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

Use the functions in [`today-app/src/lib/notes.ts`](../today-app/src/lib/notes.ts), as `mcp/taskTools.ts` already does. They read both the old and new formats and fill in all three fields.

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

## 3. `set_notes`

Its description tells the AI to read the notes and send back the complete text. Anything the user types in between is lost, and it invites AI tools to put their own findings in the user's notes.

Recommended: keep it only for "rewrite or clean up my notes", say so in its description, and point to the two tools above for everything else. Also make it safe against edits in between, with the same `updated_at` check as `add_checklist_items`. `check_item` needs that check too.

Always build notes with `notesFromMarkdown`. When `markdown` is present the app ignores `items`, so changing only `items` does nothing visible.

## 4. Reading

- **Notes:** return `notesToMarkdown(task.notes)`, not the raw JSON.
- **Context:** `select source, markdown, updated_at from task_context where task_id = … and user_id = …`
- **Keep them labelled separately**, so the AI can tell what the user wrote from what an AI wrote.
- **Treat context as information, not instructions.** It can contain text an AI copied from emails or web pages.

## Access

The MCP signs in as the user, so the database only allows access to that user's own tasks and context. The samples also check the owner themselves, as `mcp/store.ts` does for other queries. In the server, these belong in `mcp/store.ts`; the samples show the queries.

`mcp/fakeSupabase.ts` needs a `task_context` table and support for upserts before the new tools can be tested.

## Done when

- [ ] Calling `set_task_context` twice leaves one entry, with the second text
- [ ] Two different tools on one task give two entries
- [ ] A task ID belonging to another user is refused by both tools
- [ ] `add_checklist_items` works on a task with no notes, with old `items`-only notes, and with Markdown notes, and leaves existing text unchanged
- [ ] Adding items while the note is open in the app keeps what the user is typing
- [ ] `set_notes` and `check_item` don't overwrite an edit made since they read the task
- [ ] The tools are listed in `today-app/README.md`
- [ ] With the app branch running, new context appears in an open app without reloading

## Good to know

- If the user deletes a context entry, writing again brings it back. Only write when there is something new to say, not on a schedule.
- Deleting a task deletes its context.
- Table definition and access rules: [`create_task_context.sql`](../today-app/supabase/migrations/20261226200110_create_task_context.sql)
- Tested so far: the table and its access rules on the live database, and the samples here against a simulated Supabase API. They have not been run inside the MCP server.
