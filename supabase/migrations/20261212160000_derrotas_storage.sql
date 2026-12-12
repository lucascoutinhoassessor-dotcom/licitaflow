-- Vitórias e derrotas na Análise de empresas (docs/derrotas-empresas.md).
-- Os dados ficam no Storage (bucket privado), fora do banco: cerca de 100 MB em 256 arquivos compactados,
-- trocados uma vez por semana pela carga do GitHub Actions. Só o servidor (chave de serviço) lê e grava;
-- nenhuma política para usuários, então o app do cliente não acessa o bucket diretamente.
insert into storage.buckets (id, name, public, file_size_limit)
values ('derrotas', 'derrotas', false, 8388608)  -- 8 MB por arquivo
on conflict (id) do nothing;

do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set allowed_mime_types = array['application/gzip', 'application/json'] where id = 'derrotas'$q$;
  end if;
end $$;
