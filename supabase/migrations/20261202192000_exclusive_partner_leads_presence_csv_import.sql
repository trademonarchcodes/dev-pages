-- Exclusive lead claims, CSV import support, and member activity tracking.
alter table private.partner_leads alter column partner_id drop not null;
alter table private.partner_leads add column if not exists claimed_at timestamptz;
alter table private.partner_leads add column if not exists dedupe_key text;
alter table private.partner_leads add column if not exists imported_by uuid references auth.users(id);
alter table private.partner_leads add column if not exists source text not null default 'manual';
create unique index if not exists partner_leads_dedupe_key_uidx on private.partner_leads(dedupe_key) where dedupe_key is not null;
create index if not exists partner_leads_available_idx on private.partner_leads(created_at desc) where partner_id is null;
create index if not exists partner_leads_owner_idx on private.partner_leads(partner_id,created_at desc);
create table if not exists private.member_presence (
 user_id uuid primary key references auth.users(id) on delete cascade,
 session_started_at timestamptz not null,
 last_seen_at timestamptz not null,
 total_active_seconds bigint not null default 0 check(total_active_seconds>=0),
 updated_at timestamptz not null default now()
);
alter table private.member_presence enable row level security;
revoke all on table private.member_presence from public,anon,authenticated;
grant all on table private.member_presence to service_role;
create or replace function private.record_member_heartbeat(p_user_id uuid)
returns table(session_started_at timestamptz,last_seen_at timestamptz,total_active_seconds bigint)
language plpgsql security definer set search_path=''
as $$
declare v_now timestamptz:=clock_timestamp(); declare v_started timestamptz; declare v_seen timestamptz; declare v_total bigint;
begin
 if p_user_id is null then raise exception 'user required'; end if;
 insert into private.member_presence(user_id,session_started_at,last_seen_at,total_active_seconds,updated_at)
 values(p_user_id,v_now,v_now,0,v_now)
 on conflict(user_id) do update set
 total_active_seconds=private.member_presence.total_active_seconds+
  case when private.member_presence.last_seen_at>=v_now-interval '90 seconds'
  then least(60,greatest(0,floor(extract(epoch from(v_now-private.member_presence.last_seen_at)))::bigint)) else 0 end,
 session_started_at=case when private.member_presence.last_seen_at<v_now-interval '90 seconds' then v_now else private.member_presence.session_started_at end,
 last_seen_at=v_now,updated_at=v_now
 returning private.member_presence.session_started_at,private.member_presence.last_seen_at,private.member_presence.total_active_seconds
 into v_started,v_seen,v_total;
 return query select v_started,v_seen,v_total;
end $$;
revoke all on function private.record_member_heartbeat(uuid) from public,anon,authenticated;
grant execute on function private.record_member_heartbeat(uuid) to service_role;
create or replace function private.claim_partner_lead(p_lead_id uuid,p_partner_id uuid)
returns setof private.partner_leads language plpgsql security definer set search_path=''
as $$
begin
 if p_lead_id is null or p_partner_id is null then raise exception 'lead and partner are required'; end if;
 return query update private.partner_leads set partner_id=p_partner_id,claimed_at=clock_timestamp(),status='new'
 where id=p_lead_id and partner_id is null returning *;
end $$;
revoke all on function private.claim_partner_lead(uuid,uuid) from public,anon,authenticated;
grant execute on function private.claim_partner_lead(uuid,uuid) to service_role;
update private.partner_leads set claimed_at=coalesce(claimed_at,created_at) where partner_id is not null;
