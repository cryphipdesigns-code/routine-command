create table public.routine_health_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique,
  last_received timestamptz
);

create table public.routine_health_samples (
  user_id uuid not null references public.routine_health_connections(user_id) on delete cascade,
  sample_id uuid not null,
  starts_at timestamptz not null,
  reading jsonb not null,
  deleted boolean not null default false,
  primary key (user_id, sample_id)
);

create index routine_health_by_date on public.routine_health_samples (user_id, starts_at, sample_id) where not deleted;
alter table public.routine_health_connections enable row level security;
alter table public.routine_health_samples enable row level security;
revoke all on public.routine_health_connections, public.routine_health_samples from anon, authenticated;
grant select, insert, update, delete on public.routine_health_connections, public.routine_health_samples to service_role;
grant select (user_id, last_received) on public.routine_health_connections to authenticated;
grant select on public.routine_health_samples to authenticated;
create policy read_own_health_connection on public.routine_health_connections for select to authenticated
  using ((select auth.uid()) = user_id);
create policy read_own_recent_health on public.routine_health_samples for select to authenticated
  using ((select auth.uid()) = user_id and not deleted and starts_at >= now() - interval '33 days');

-- Check the pairing token again under the same lock that commits the batch.
-- Rotation/disconnect is atomic with respect to any upload in flight.
create function public.routine_health_receive(p_hash text, p_user uuid, p_rows jsonb, p_deleted uuid[])
returns integer language plpgsql set search_path = '' as $$
declare
  inserted integer;
begin
  perform 1 from public.routine_health_connections
    where user_id = p_user and token_hash = p_hash for update;
  if not found then return -1; end if;

  -- Keep a tombstone so a late retry cannot restore a deleted HealthKit sample.
  insert into public.routine_health_samples (user_id, sample_id, starts_at, reading, deleted)
    select p_user, id, now(), '{}'::jsonb, true from (select distinct unnest(p_deleted) as id) as removed
    on conflict (user_id, sample_id) do update set deleted = true, reading = '{}'::jsonb, starts_at = now();

  insert into public.routine_health_samples (user_id, sample_id, starts_at, reading)
    select p_user, item.id, item.starts_at, item.reading
    from jsonb_to_recordset(p_rows) as item(id uuid, starts_at timestamptz, reading jsonb)
    where item.starts_at >= now() - interval '33 days'
    on conflict (user_id, sample_id) do nothing;
  get diagnostics inserted = row_count;

  delete from public.routine_health_samples where user_id = p_user and starts_at < now() - interval '33 days';
  if jsonb_array_length(p_rows) > 0 or cardinality(p_deleted) > 0 then
    update public.routine_health_connections set last_received = now() where user_id = p_user;
  end if;
  return inserted;
end;
$$;
revoke execute on function public.routine_health_receive(text, uuid, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.routine_health_receive(text, uuid, jsonb, uuid[]) to service_role;
