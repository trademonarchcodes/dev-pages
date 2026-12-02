-- Phase 5: atomic server-side API rate limiting.
-- The service-role Edge Function is the only caller; end users cannot inspect
-- or mutate counters. Buckets contain opaque user/action identifiers only.
create table if not exists private.api_rate_limits (
  bucket_key text primary key check (length(bucket_key) between 1 and 200),
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);

alter table private.api_rate_limits enable row level security;
revoke all on table private.api_rate_limits from public, anon, authenticated;
grant all on table private.api_rate_limits to service_role;

create or replace function private.consume_api_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_started_at timestamptz;
  v_now timestamptz := pg_catalog.now();
begin
  if p_bucket_key is null or pg_catalog.length(p_bucket_key) < 1
     or pg_catalog.length(p_bucket_key) > 200
     or p_limit is null or p_limit < 1 or p_limit > 1000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 3600 then
    raise exception 'Invalid rate-limit parameters';
  end if;

  insert into private.api_rate_limits(bucket_key, window_started_at, request_count, updated_at)
  values (p_bucket_key, v_now, 1, v_now)
  on conflict (bucket_key) do update
    set window_started_at = case
          when private.api_rate_limits.window_started_at <= v_now - pg_catalog.make_interval(secs => p_window_seconds)
          then v_now else private.api_rate_limits.window_started_at end,
        request_count = case
          when private.api_rate_limits.window_started_at <= v_now - pg_catalog.make_interval(secs => p_window_seconds)
          then 1 else private.api_rate_limits.request_count + 1 end,
        updated_at = v_now
  returning request_count, window_started_at into v_count, v_started_at;

  return v_count <= p_limit;
end;
$$;

revoke all on function private.consume_api_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function private.consume_api_rate_limit(text, integer, integer) to service_role;

-- Opportunistic bounded cleanup can be scheduled separately; expired buckets
-- are harmless and are reset atomically when their next request arrives.
