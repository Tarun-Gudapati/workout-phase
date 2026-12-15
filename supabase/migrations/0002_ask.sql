-- Ask (AI coach): a daily question limit per user, so a leaked session cannot run up the Claude bill.
-- Safe to run again.

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);

-- No policies: the table is reached only through take_ai_quota().
alter table public.ai_usage enable row level security;

-- Counts one question for the caller. Returns false, and counts nothing, once today's limit is reached.
create or replace function public.take_ai_quota(daily_limit int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  used int;
begin
  if uid is null then
    return false;
  end if;
  insert into ai_usage (user_id, day, count) values (uid, current_date, 1)
  on conflict (user_id, day) do update set count = ai_usage.count + 1
    where ai_usage.count < least(daily_limit, 100)
  returning count into used;
  return used is not null;
end;
$$;

revoke all on function public.take_ai_quota(int) from public, anon;
grant execute on function public.take_ai_quota(int) to authenticated;
