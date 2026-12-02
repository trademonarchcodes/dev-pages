-- Phase 2: retain source upload linkage for each Pages deployment.
alter table private.deployments
  add column if not exists website_upload_id uuid
  references private.website_uploads(id) on delete set null;

create index if not exists deployments_website_upload_idx
  on private.deployments(website_upload_id)
  where website_upload_id is not null;

create index if not exists deployments_project_created_idx
  on private.deployments(project_id, created_at desc);
