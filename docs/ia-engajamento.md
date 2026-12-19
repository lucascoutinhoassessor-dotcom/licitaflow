# IA de engajamento

Master → Relacionamento → **IA de engajamento** (`/master/engajamento`).

Ao longo do dia, cada cliente recebe no sino e no celular a mensagem mais útil para o momento dele. A rotina é
inspirada na IA de engajamento do CallBot AI, adaptada às licitações.

## Como funciona

1. **Turnos.** Manhã, meio do dia, tarde e fim do dia, cada um com horário próprio (Brasília, 7h às 21h) ou desligado.
   O agendador `licitaflow-engajamento` (pg_cron, a cada 5 min) roda o turno que chegou, até 2 h depois do horário,
   uma vez por dia, nos dias escolhidos.
2. **Sinais de uso** (`licitaflow_engajamento.sinais`): empresa cadastrada, Radar configurado, dias sem abrir o app,
   disputas de hoje e de amanhã, prazos de hoje, oportunidades novas e sem análise, documentos vencendo, processos
   ativos, aparelhos com push e os avanços de hoje e de ontem (oportunidades decididas no Radar e processos criados).
3. **Gatilhos** com prioridade: o que falta configurar, quem sumiu, disputa e prazo do dia, resultado do dia, Radar
   esperando, documentos, notificações desligadas e dicas em rodízio. A lista fica igual em
   `licitaflow_engajamento.gatilhos()` e `src/lib/iaEngajamento.ts` (o teste confere).
4. **Escolha**: em cada turno, o modelo mais urgente que vale para o cliente, sem repetir modelo dentro do descanso
   (padrão 4 dias) nem a mesma situação duas vezes no dia. Urgentes (prioridade 70+) saem no turno em que aparecem;
   as dicas se espalham pelos turnos até o limite do dia (padrão 2 por cliente).
5. **IA (opcional, ligada por padrão)**: a mensagem fica como rascunho e o banco chama `/api/push
   {acao:'engajamento'}` com o token do agendador. A IA reescreve com o tom, a orientação geral e a do cliente, sem
   inventar fatos (`server/engajamentoIA.js`). Qual IA: o Haiku, se houver `ANTHROPIC_API_KEY` na Vercel; senão, a IA
   de Master → IA dos agentes (o Gemini só para os clientes liberados lá). Sem IA para o cliente, com erro ou após
   20 min, sai o texto do modelo.
6. **Revisão (opcional)**: com "Revisar antes de enviar", as mensagens esperam o OK do master no topo da aba
   (aprovar com ajuste ou descartar). O que não for revisado no dia expira.
7. **Entrega**: sino de cada pessoa (tipo `engajamento`) e fila `notificacoes_envios` (origem `ia`, chave
   `engajamento`), que o agendador de lembretes entrega por push. Respeita a preferência de lembretes da pessoa.
   O canal de reserva (e-mail/WhatsApp) só é usado se o master ligar.

## Botões da aba

- **Ligar/Desligar rotina diária.** Nasce desligada: nada sai sozinho até o master ligar.
- **Rodar agora**: roda um turno na hora para todos os clientes, mesmo com a rotina desligada (respeita pausas,
  limite do dia e descanso).
- **Prévia por cliente**: o que cada turno mandaria hoje e por quê; **Ver como a IA escreveria** mostra o texto da
  IA sem gravar nada.
- **Modelos**: criar, editar, pausar e excluir, com exemplo ao vivo e aviso de variável escrita errado.
- **Clientes**: pausar, limite próprio por dia e orientação para a IA; enviadas, lidas e taxa de leitura em 7 dias.

## Relação com as Mensagens da IA

A rotina de novidades (`/master/mensagens-ia`: oportunidades novas, disputas, prazos e documentos em horários
fixos) continua independente. O engajamento instalado lá em 06/12 segue só em prévia.

## Testes

- `scripts/test-engajamento.mjs` (PGlite, todas as migrações): rotina, limites, descanso, pausa, IA, revisão,
  painel, expiração e permissões.
- `server/engajamentoIA.test.ts`, `src/lib/iaEngajamento.test.ts`, `src/pages/master/Engajamento.test.tsx`.

## Plano de hoje, metas e pontos (migração `20261212140000_plano_de_hoje.sql`)

Ligado por padrão; o master liga ou desliga em **Master → IA de engajamento → Plano de hoje, metas e pontos no app
do cliente**. Desligado, o cartão do Painel e a página **Metas e pontos** (`/app/metas`) somem e as mensagens não
falam do plano.

1. **Metas automáticas do dia** (`licitaflow_plano.metas_automaticas`): às 6h30 (Brasília) o banco monta até 3 metas
   para cada empresa que usou o app nos últimos 30 dias (sábado e domingo só para quem tem meta própria do dia), em
   ordem: cadastrar a empresa ou configurar o Radar, cumprir os prazos de hoje, decidir as oportunidades do Radar
   (até 5), renovar um documento vencendo, avançar um processo no Kanban, colocar um edital novo nos processos.
   O alvo fica congelado no dia (`plano_dias`); quem abre o app antes das 6h30 recebe o plano na hora.
2. **Metas próprias** (`plano_metas`, até 10 ativas): o cliente escolhe o indicador (oportunidades decididas,
   editais nos processos, processos avançados, propostas enviadas, vitórias, documentos, prazos cumpridos), o alvo e
   o período (dia, semana, mês). Leitor vê, mas não cria nem edita. As do dia entram no Plano de hoje.
3. **Metas da Mentoria**: as mesmas de `mentoria_metas`, com o mesmo cálculo da aba Mentoria.
4. **Medição**: tudo pelo que a empresa fez no app (`radar_sugestoes.decidido_em`, `processos.created_at`, mudanças
   de etapa em `processo_eventos`, documentos criados ou alterados, `prazos.concluido_em`). Meta cumprida fica
   cumprida mesmo que algo seja desfeito depois.
5. **Pontos** (nunca diminuem): meta do dia 10; plano completo +20; meta própria batida 15 (do dia) ou 30 (semana/mês);
   meta da Mentoria batida 30 (`plano_conquistas`, uma vez por período). **Níveis**: Iniciante 0, Em ritmo 100,
   Competidor 300, Estrategista 700, Especialista 1500, Referência 3000, Mestre das licitações 6000.
   **Sequência**: dias seguidos com pelo menos uma meta cumprida; sábado e domingo sem meta não quebram.
6. **Fechamento**: às 23h45 o banco mede de novo o dia de todo mundo que tem plano, e quem cumpriu sem voltar ao
   app também ganha os pontos. Cron `licitaflow-plano` a cada 15 min (só age às 6h30 e às 23h45).
7. **Mensagens**: os sinais da rotina ganham `plano_feitas`, `plano_total`, `plano_faltam`, `sequencia`, `pontos`,
   `pontos_hoje` e `nivel`, e há três gatilhos novos: `sequencia_risco` (84, sequência de 2+ dias e nenhuma meta
   hoje), `plano_completo` (83) e `plano_pendente` (68, dica espalhada). Quatro modelos novos levam a `/app/metas`.
8. **Master**: cada cliente mostra nível, pontos, sequência e o plano de hoje (`admin_plano_resumo`).

Testes: `scripts/test-plano.mjs` (58 verificações), `src/lib/planoHoje.test.ts`, `src/pages/app/Metas.test.tsx`.

## Metas da equipe e rotina pessoal (migração `20261220120000_metas_equipe_rotina_pessoal.sql`)

**Metas da equipe** (`plano_metas`, página **Metas e pontos**):

1. **Períodos**: dia, semana, mês, **trimestre** e **ano** (fuso de Brasília). Pontos por meta batida: 15 (dia), 30
   (semana ou mês), 60 (trimestre), 120 (ano), em `licitaflow_plano.pontos_meta`.
2. **Responsável**: o gestor (proprietário ou administrador) atribui a meta a um colaborador (não leitor) ou à empresa
   toda. O colaborador cria metas só para si ou para a empresa toda e não muda nem encerra a meta que o gestor deu a ele.
   Limites: 10 ativas por responsável, 40 por empresa.
3. **Regra de contagem**: "só o que o responsável fizer" ou "tudo o que a equipe fizer". Quem fez: quem decidiu a
   oportunidade, quem criou o processo ou o documento, o responsável do prazo; nas etapas do Kanban, o responsável do
   processo (ou quem moveu o cartão).
4. **Unidade**: quantidade ou reais (coluna gerada pelo indicador). **Valor ganho** = adjudicado (ou o proposto, se o
   adjudicado está vazio) dos processos homologados/concluídos; **valor disputado** = estimado dos editais com proposta
   enviada. O estimado nunca entra no valor ganho.
5. **Fonte**: automática (o app conta), manual (só registros) ou mista. O indicador **livre** é sempre manual.
6. **Registros manuais** (`plano_registros`): aparecem marcados como "manual", com quem fez, e o andamento mostra
   "App" e "Manual" separados. Nada conta duas vezes: cada atividade tem uma chave (`licitaflow_plano.atividades`); o
   mesmo processo não é registrado duas vezes na mesma meta, o registro de um processo que o app já contou é recusado e,
   se o app passar a contar depois, o registro é ignorado no total (aparece como "ignorado").

**Rotina pessoal** (Configurações → **Minha rotina de metas**; master liga em IA de engajamento → "Rotina pessoal de
cada usuário"; nasce **desligada**):

1. No fuso de cada pessoa: **planejamento** (8h), **acompanhamento** (12h) e **revisão** (17h), nos dias da rotina;
   na segunda o planejamento vira o **da semana**, na sexta a revisão vira o **resumo da semana** e no último dia do mês
   (qualquer dia da semana) sai o **fechamento**. Cada pessoa muda os horários, desliga cada momento ou tudo.
2. Texto montado no banco (`licitaflow_engajamento.rotina_texto`), sem IA: só números reais e só o que falta fazer.
   Sem pendência, nada sai (fica registrado como `sem_pendencia` em `engajamento_rotina`).
3. Roda dentro do cron `licitaflow-engajamento` (a cada 5 min, até 2 h depois do horário, uma vez por bloco do dia),
   entrega no sino e na fila de push (reserva só se ligada no master). Respeita pausa do cliente e o Plano de hoje.
4. Quem desliga "Receber as mensagens de engajamento" também deixa de receber os turnos da IA de engajamento.

Testes: `scripts/test-plano.mjs` (90 verificações), `scripts/test-engajamento.mjs` (82), `src/lib/planoHoje.test.ts`,
`src/pages/app/Metas.test.tsx`.
