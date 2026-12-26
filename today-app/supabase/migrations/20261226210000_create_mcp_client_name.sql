-- The name of the app the caller signed in through, such as "Claude". The MCP server uses
-- it as the source of task context, so that every tool keeps its own entry per task.
-- Security definer, because users can't read auth.oauth_clients; it only reveals the name of
-- the app that is asking. Null when signed in to Today itself.
create function public.mcp_client_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select client_name from auth.oauth_clients where id = (auth.jwt() ->> 'client_id')::uuid
$$;

revoke execute on function public.mcp_client_name() from public, anon;
grant execute on function public.mcp_client_name() to authenticated;
