alter table private.developer_partner_applications
  drop constraint if exists developer_partner_applications_amount_minor_check;
alter table private.developer_partner_applications
  add constraint developer_partner_applications_amount_minor_check check (amount_minor >= 0);

create or replace function private.redeem_developer_partner_invite_code(
  p_code_hash text,
  p_user_id uuid,
  p_email text,
  p_display_name text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code private.developer_partner_invite_codes%rowtype;
  v_application_id uuid;
  v_name text;
  v_slug text;
begin
  if p_code_hash is null or length(p_code_hash) <> 64 or p_user_id is null or p_email is null then
    raise exception 'A valid invitation code and signed-in account are required';
  end if;

  update private.developer_partner_invite_codes
     set status = 'used',
         used_by = p_user_id,
         used_at = clock_timestamp(),
         reserved_by = null,
         reserved_until = null
   where code_hash = p_code_hash
     and status = 'active'
     and expires_at > clock_timestamp()
   returning * into v_code;

  if not found then
    raise exception 'Invitation code is invalid, expired, revoked or already used';
  end if;

  v_name := coalesce(nullif(btrim(p_display_name), ''), split_part(lower(p_email), '@', 1));
  v_slug := regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  if v_slug = '' then v_slug := 'developer'; end if;
  v_slug := left(v_slug, 45) || '-' || left(replace(p_user_id::text, '-', ''), 6);

  insert into public.user_roles(user_id, role, granted_by)
  values (p_user_id, 'developer', v_code.created_by)
  on conflict (user_id, role) do nothing;

  insert into private.partner_profiles(id, display_name, contact_email)
  values (p_user_id, v_name, lower(p_email))
  on conflict (id) do update set display_name = excluded.display_name,
                                 contact_email = excluded.contact_email;

  insert into public.developer_profiles(id, slug, display_name)
  values (p_user_id, v_slug, v_name)
  on conflict (id) do update set display_name = excluded.display_name,
                                updated_at = clock_timestamp();

  insert into private.developer_partner_applications(
    user_id, email, currency, amount_minor, status, provider,
    provider_reference, is_test, invite_code_id, paid_at, approved_at
  ) values (
    p_user_id, lower(p_email), v_code.currency, 0, 'approved', 'invitation',
    'DVPINVITE-' || replace(gen_random_uuid()::text, '-', ''),
    false, v_code.id, clock_timestamp(), clock_timestamp()
  ) returning id into v_application_id;

  update private.developer_partner_invite_codes
     set application_id = v_application_id
   where id = v_code.id;

  return jsonb_build_object(
    'ok', true,
    'application_id', v_application_id,
    'invite_code_id', v_code.id,
    'status', 'approved'
  );
end;
$$;

revoke all on function private.redeem_developer_partner_invite_code(text, uuid, text, text) from public, anon, authenticated;
grant execute on function private.redeem_developer_partner_invite_code(text, uuid, text, text) to service_role;
