-- Phase 2 repository-link integrity.
create unique index if not exists github_connections_one_per_user_uidx
  on private.github_connections(user_id);
create unique index if not exists project_repositories_one_per_project_uidx
  on private.project_repositories(project_id);
