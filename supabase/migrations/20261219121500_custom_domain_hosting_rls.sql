alter table private.custom_domain_hosting_requests enable row level security;
revoke all on private.custom_domain_hosting_requests from public, anon, authenticated;
grant all on private.custom_domain_hosting_requests to service_role;
