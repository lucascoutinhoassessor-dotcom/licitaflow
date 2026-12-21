// Emula o contexto de autenticação HTTP somente nos bancos de teste.
export const authJwtFixture = `create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;`
