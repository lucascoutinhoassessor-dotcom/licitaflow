# Pendências do Vigia

O cron `licitaflow-pav-vigias` confere a cada minuto as organizações com pregão monitorado. Depois de cinco minutos no mesmo estado, registra o aviso no sino e na fila de push. Enquanto a falha continuar, lembra quinze minutos após o primeiro aviso e depois no máximo uma vez por hora, entre 7h e 21h de Brasília. Ao voltar da noite, envia somente o lembrete atual.

- `sem_sinal`: nenhum aparelho enviou sinal nos últimos três minutos.
- `sem_login`: há aparelho respondendo, mas nenhum informa login utilizável no Compras.gov.br.
- `sem_leitura`: o leitor declarou falha, ou uma interrupção ainda espera uma leitura comprovada após a reconexão.

O sinal e a presença do token não comprovam leitura. A retomada de um incidente exige `ultima_leitura_confirmada_em` posterior ao início da interrupção e com até vinte minutos. Essa janela vale para comprovar a retomada; não gera falha durante operação normal com cadências de leitura de 2, 5, 15 ou 60 minutos. Clientes antigos sem esse campo permanecem aguardando comprovação. O Pregão ao Vivo 0.2.26 e o motor web atual do Sentinela publicam o campo após leitura aceita.

O incidente e a sequência do aviso formam a chave de deduplicação. Conferências simultâneas são serializadas por advisory lock. Uma nova situação substitui pushes anteriores ainda pendentes; o histórico do sino permanece. Uma entrega já reservada ou aceita pelo provedor pode estar em trânsito. Preferência Sentinela, associação à organização e inscrição de push continuam sendo respeitadas; permissão e exibição no Android dependem do aparelho.

Aplicar `20261215182457_vigia_alertas_persistentes.sql` após revisão e publicar a aplicação. A migração atualiza a função chamada pelo cron existente, sem criar outro agendamento nem alterar licenças, cookies ou expiração do portal. `node scripts/test-pav-triade.mjs` executa a política no Postgres em memória; inclui lembretes, deduplicação, preferências, data inválida/futura, recuperação com prova e isolamento entre organizações.

Para o diagnóstico Android, `pav_computadores.estado.revisao_painel` informa a revisão pública do motor efetivamente carregado. O campo reutiliza a revisão do build já exibida no painel e segue na gravação normal, sem chamada extra. Compare-a à revisão publicada; depois compare `execucao.ciclo_nativo_em`, `execucao.sinal_confirmado_em`, `sinal_em` e `recuperacoes_painel` durante um período prolongado com a tela bloqueada. `ultima_leitura_confirmada_em` continua sendo uma comprovação separada. Carregar o motor ou receber heartbeat não comprova leitura no portal.
