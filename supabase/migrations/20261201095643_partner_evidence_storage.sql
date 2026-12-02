-- Recovered from the original applied source at commit dd64dd68f857d649ad5ab5e4d95670afbec54cd4.
-- Preserve this historical migration; do not re-apply it to an existing database.
-- Supabase Storage is used only for private evidence files; operational records remain in portable D1.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('devpages-partner-evidence', 'devpages-partner-evidence', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false, file_size_limit=5242880, allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "Partner can upload own evidence" on storage.objects;
create policy "Partner can upload own evidence" on storage.objects for insert to authenticated
with check (bucket_id='devpages-partner-evidence' and (storage.foldername(name))[1]=auth.uid()::text);

drop policy if exists "Partner and admin can read evidence" on storage.objects;
create policy "Partner and admin can read evidence" on storage.objects for select to authenticated
using (bucket_id='devpages-partner-evidence' and ((storage.foldername(name))[1]=auth.uid()::text or lower(coalesce(auth.jwt()->>'email',''))='devlyonofficial@gmail.com'));

drop policy if exists "Partner can delete own evidence" on storage.objects;
create policy "Partner can delete own evidence" on storage.objects for delete to authenticated
using (bucket_id='devpages-partner-evidence' and (storage.foldername(name))[1]=auth.uid()::text);
