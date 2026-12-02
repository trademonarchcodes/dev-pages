-- Remove a redundant unique index on the project_repositories primary key.
drop index if exists private.project_repositories_one_per_project_uidx;
