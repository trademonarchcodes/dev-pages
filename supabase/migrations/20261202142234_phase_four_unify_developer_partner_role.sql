begin;
-- Legacy partner accounts become the single developer role. Preserve one role row per account.
delete from public.user_roles legacy
using public.user_roles current
where legacy.user_id = current.user_id
  and legacy.role = 'partner'
  and current.role = 'developer';
update public.user_roles set role = 'developer' where role = 'partner';
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role = any (array['customer'::text, 'developer'::text, 'admin'::text]));
commit;
