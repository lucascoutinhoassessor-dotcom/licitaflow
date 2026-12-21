# Preferências de IA por função (candidato não integrado)

Execute `node --test scripts/test-ia-preferencias-candidata.mjs`. Testes isolados com armazenamento e identidade sintéticos. Nenhuma produção, API, tela, provider, flags ou DDL. Não consome a sonda #225 nem altera a política #226. Em todos os casos, o modo efetivo segue legado.

## Por que não gravamos em uma tabela atual

No commit de base, `server/iaPlataforma.js` usa `ia_preferencia_org` em `chaveDaPlataforma` para escolher um provedor/modelo ativos **no Assistente**. Isso é comportamento efetivo, sem a granularidade de empresa, função, revisão e destino. Reaproveitá-la para rascunhos mudaria o significado de dados em uso. Os registros `ia_chaves_agentes` e `ia_chaves_plataforma` são de configuração por provedor; `modelo`, `modelos` e `disponiveis` são valores operacionais, não preferências inativas. Gravar fila em `ia_chaves_agentes` armazena material de chave e, se ativa, desativa outras conexões. Não há adaptador de armazenamento seguro e compatível identificado para essa granularidade.

## Contrato do futuro adaptador

- Verificar identidade Master no servidor antes de acessar metadados ou preferências. Conferir vínculo da empresa com a organização e manter as chaves de escopo separadas por destino e função.
- Validar referência por provedor/modelo contra metadados de credencial cadastrada **nesse destino**, não exibir material de chave. Conhecer o principal efetivo sem alterá-lo; no Assistente ele pode variar pela organização. O adaptador deve falhar fechado quando não puder provar qual é o principal. Não confundir modelo cadastrado com geração disponível, quota ou tarifa verificadas.
- Gravar apenas referências e estado de revisão; exigir compare-and-set atômico. Restaurar modo legado sem exclusão. O contrato não tem operação de ativação e não é usado para selecionar provedores.
- Exigir armazenamento comprovadamente autorizado e compatível com a capacidade antes de integrar; a fixture em memória não é armazenamento durável nem prova o snapshot/isolamento de um futuro adaptador em produção. Não criar novos serviços, tabelas ou subscrições nesta entrega.
