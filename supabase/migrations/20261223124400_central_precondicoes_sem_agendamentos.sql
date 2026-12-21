begin; do $$ begin
 if to_regnamespace('licitaflow_central') is not null or to_regprocedure('public.consultora_acesso(text)') is null or to_regclass('public.consultora_grupos') is null
 then raise exception 'perfil Central puro incompatível';end if;
end $$; commit;
