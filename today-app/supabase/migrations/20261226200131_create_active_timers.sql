-- The running timer of the MCP server. One per user, enforced by the primary key.
create table public.active_timers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Id of the time entry this becomes, so stopping twice can't save it twice
  entry_id uuid not null,
  -- No foreign key: a timer outlives its task, as in the app
  task_id uuid not null,
  task_name text not null,
  start_time timestamptz not null
);

alter table public.active_timers enable row level security;

grant select, insert, delete on public.active_timers to authenticated;

create policy "Users can view own timer"
  on public.active_timers for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can start own timer"
  on public.active_timers for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can stop own timer"
  on public.active_timers for delete to authenticated
  using ((select auth.uid()) = user_id);
