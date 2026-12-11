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

## Próximo passo

"Plano de hoje" com metas (automáticas do dia, da Mentoria e definidas pelo próprio cliente), pontos, níveis e
sequência, usando os mesmos sinais.
