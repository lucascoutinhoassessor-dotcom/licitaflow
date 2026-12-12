-- Cotador com IA (docs/cotador.md): quando a busca por palavras não acha o item no catálogo (CATMAT/CATSER), a IA
-- propõe os termos do catálogo e escolhe o item certo entre os encontrados. Limite por plano em itens por mês
-- (chave "cotador-ia" em limites_ia; o master ajusta em Planos ou por cliente). Uso registrado em ia_uso.
update public.plataforma_planos set limites_ia = limites_ia || jsonb_build_object('cotador-ia',
  case id when 'trial' then 10 when 'essencial' then 50 when 'profissional' then 200 when 'assessoria' then 500 else 0 end)
where not (limites_ia ? 'cotador-ia');
