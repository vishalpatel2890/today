-- Context that AI tools write about a task, kept apart from the user's own notes.
-- Each source has one entry per task, which it refreshes with:
--   insert into task_context (task_id, source, markdown) values (...)
--   on conflict (task_id, source) do update set markdown = excluded.markdown;

create table public.task_context (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  source text not null check (char_length(btrim(source)) between 1 and 80),
  markdown text not null check (char_length(markdown) between 1 and 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id, source)
);

create index task_context_user_id_idx on public.task_context (user_id);

create function public.set_task_context_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger task_context_updated_at
  before update on public.task_context
  for each row execute function public.set_task_context_updated_at();

alter table public.task_context enable row level security;

create policy "Users can view own task context" on public.task_context
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "Users can insert context for own tasks" on public.task_context
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tasks t where t.id = task_id and t.user_id = (select auth.uid()))
  );

create policy "Users can update own task context" on public.task_context
  for update to authenticated using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tasks t where t.id = task_id and t.user_id = (select auth.uid()))
  );

create policy "Users can delete own task context" on public.task_context
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.task_context from anon;
grant select, insert, update, delete on public.task_context to authenticated;

-- Show new context in open apps right away
alter publication supabase_realtime add table public.task_context;
