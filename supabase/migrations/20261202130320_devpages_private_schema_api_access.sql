alter role authenticator set pgrst.db_schemas = 'public, graphql_public, private';
notify pgrst, 'reload config';
