-- Lets open apps notice right away when the timer is started or stopped somewhere else
alter publication supabase_realtime add table public.active_timers;
