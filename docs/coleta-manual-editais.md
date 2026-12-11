# Atualização manual de editais (Master)

Em **Master → Integrações → Base rápida de dados brutos (Turso)**, **Atualizar base agora** solicita uma rodada incremental de editais e, se não houver execução em andamento, pede o disparo imediato. Confirmação do pedido não significa que a rodada começou. É diferente de **Atualizar status**: este último só consulta indicadores.

- O botão exige uma sessão autenticada de Master. O pedido tem autor e data registrados na tabela privada, mas a interface não recebe a identidade do autor.
- O fluxo de produção continua sendo `licitaflow-turso-coleta` → `/api/oportunidades?acao=turso-coletar`. Não é criado outro cron. O botão usa o mesmo disparador privado com o destino e token já configurados no servidor. Se a coleta estiver em execução ou o disparo falhar, o cron normalmente pega o pedido. Cada pedido manual pode executar uma rodada incremental adicional de editais, dentro das cotas e dos intervalos existentes; não dispara a coleta de mercados, uma varredura nem ignora pausas. Um acionamento manual que chegar depois de o cron já assumir o mesmo pedido sai sem coletar. Cada execução passa a fazer até duas RPCs leves adicionais de controle.
- A próxima rodada disponível aproveita as consultas incrementais de publicações e atualizações, que trazem novos registros e correções publicados no PNCP. Não equivale a varrer todos os editais, atualizar todo o banco ou garantir que um edital específico já chegou.
- A fila aceita apenas um pedido ativo, com intervalo mínimo de 5 min entre pedidos e expiração de 15 min. Cron inativo ou configuração desativada não aceitam novo pedido. A concessão de 90 s (função de até 60 s) impede outra rodada simultânea e o UUID impede que uma conclusão antiga libere a nova rodada.
- “Na fila” e “Em andamento” nunca afirmam que a base foi atualizada. Uma rodada sem resposta utilizável é reagendada dentro do prazo normal do cron; uma rodada com consultas parciais é marcada como parcial. Nenhum resultado positivo é atribuído somente à confirmação do clique.

## Teste e publicação

`npx vitest run server/coleta-manual.test.ts server/turso.test.ts src/components/AtualizacaoManualEditais.test.tsx`: Postgres PGlite temporário, relógio/entradas controláveis, autorização simulada por papel, Turso/PNCP/cron fictícios. Nenhuma chamada real, token de produção ou disparo a um serviço externo. Confirme o botão com status sintético numa prévia local.

Antes de publicar: backup verificável da definição do coletor/cron e banco; aplicar a migração isolada antes do deploy que exige as RPCs; conferir os nomes/permissões em leitura e só então publicar o código. Não clicar no botão em produção para smoke test sem aprovação.

Reversão: reverter o deploy do código primeiro. O agendamento não foi alterado; a versão anterior ignora as novas tabelas. Se for desfazer o schema, somente após restaurar o código que não exige as RPCs e guardar o histórico de pedidos. Restaure a definição de `licitaflow_turso.disparar()` do backup antes de remover o overload privado `disparar(boolean)` e as tabelas/RPCs desta migração. Se o schema estiver ausente, a interface mostra “Controle de atualização manual indisponível” e desabilita o botão; o endpoint novo não prossegue sem a concessão, portanto não publique o código antes da migração.
