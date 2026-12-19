# Sentinela (agente)

A Sentinela vigia no PNCP os editais dos processos em andamento e avisa quando algo muda. Ela não usa IA, então não gera custo de IA nem registro em `ia_uso`.

## O que ela detecta

| Mudança | Nível |
|---|---|
| Situação da compra (ex.: Divulgada → Suspensa, Revogada, Anulada) | alto quando suspensa, revogada ou anulada; médio nos outros casos |
| Prazo final das propostas (`dataEncerramentoProposta`) | alto |
| Início do recebimento de propostas | médio |
| Documento novo | alto se o nome tiver errata, retificação, impugnação, esclarecimento, aviso, suspensão, adiamento etc.; médio nos outros casos |
| Documento retirado ou inativado | baixo |
| Resultado publicado (`existeResultado`) | médio |
| Valor estimado alterado | baixo |
| Edital fora do PNCP (a compra e os arquivos respondem 404) | alto |

A primeira leitura de cada edital só guarda como ele está, sem gerar aviso.

Ela agora registra o início do acompanhamento no histórico de cada processo, mesmo sem mudanças. O painel mostra a empresa e o CNPJ vinculados, a situação publicada, os documentos consultados, falhas e a próxima consulta. Uma falha ou atraso do agendador não aparece como monitoramento ativo.

O painel também consulta o histórico oficial da contratação, incluindo publicações anteriores ao início do monitoramento, com data, operação, documento ou item e justificativa informada. A leitura percorre 100 registros por rodada e guarda as 200 publicações mais recentes consultadas; a interface apresenta as últimas cinco e identifica consulta parcial ou falha. Essas publicações antigas não geram push retroativo.

## Resultados por CNPJ

Quando a compra informa `existeResultado`, o servidor consulta os itens paginados e seus resultados públicos, incluindo cancelamentos e cadastro de reserva. O resumo cruza `niFornecedor` com o CNPJ da **empresa vinculada ao processo**, dentro da organização autorizada. Ele não usa a empresa atualmente selecionada no filtro e não envia o cadastro privado do cliente ao PNCP.

Cada rodada confere até 10 itens, com 5 consultas simultâneas, e continua do ponto salvo após 30 minutos. A tela identifica leituras parciais e falhas; resultados anteriores são preservados durante uma falha. Publicações e alterações de resultado entram nos avisos e no histórico. A primeira fotografia continua sem gerar alerta de mudança.

A ausência do CNPJ nos resultados não confirma derrota, desclassificação ou inabilitação. As etapas do Kanban continuam sob controle da equipe. O PNCP não fornece todos os lances, mensagens e acontecimentos da sessão em tempo real; acompanhe também o portal da disputa.

Referência dos endpoints e campos: [Manual de Integração do PNCP](https://pncp.gov.br/manual/pt-br/latest/singlehtml/), consultas de itens e de resultados do item.

Os níveis alto e médio vão por push para os membros da organização: um push por processo, que abre o processo ao ser tocado. Os três níveis entram no histórico do processo e na tela **Agentes de IA → Sentinela**.

## Como os avisos são escritos

- **Identificação da compra:** cada aviso traz modalidade, número e órgão (ex.: "Pregão Eletrônico nº 45/2026 · Prefeitura de X (MG)"). O push usa isso no título.
- **Documentos classificados:** o tipo vem do nome e do tipo informado ao PNCP, com o nome do arquivo limpo (sem extensão, sublinhados e códigos internos). Tipos:
  - errata / retificação;
  - resposta a esclarecimento;
  - impugnação;
  - aviso de suspensão ou nova data;
  - revogação ou anulação;
  - recurso / contrarrazões;
  - ata / julgamento;
  - resultado / homologação;
  - contrato / ARP;
  - nova versão do edital;
  - anexo;
  - aviso do órgão.
- **Antes e depois:** datas aparecem como "adiado" ou "antecipado", com a diferença em dias. O valor estimado mostra os valores em reais e a variação em %.
- **O que fazer:** cada aviso traz uma orientação curta ao licitante, citando a Lei 14.133 quando há prazo legal:
  - art. 55, § 1º: reabertura do prazo quando a mudança afeta as propostas;
  - art. 164: esclarecimento e impugnação até 3 dias úteis antes da abertura;
  - art. 165: recursos.

  A orientação também vai para a descrição do histórico do processo.
- **Push:** junta as mudanças por processo, com as de atenção primeiro, por exemplo "Errata / retificação do edital: Errata 01 (+1 outra mudança)".

## Como funciona

- O pg_cron roda `licitaflow_sentinela.disparar()` a cada 10 minutos. A função só chama a Vercel quando há edital com verificação vencida, em `GET /api/agentes?agente=sentinela&acao=verificar` com o header `x-coleta`. O token fica em `licitaflow_sentinela.config` e é conferido pelo banco.
- Cada rodada pega até 30 editais (`sentinela_lote`) e verifica 8 por vez, em até 200 s (a função tem 300 s).
- Para cada edital, a Sentinela lê a compra no PNCP. Se `dataAtualizacaoGlobal` não mudou e a lista de arquivos foi lida há menos de 6 h, para por aí: uma chamada só. Caso contrário, relê os arquivos e compara (`server/sentinela.js`).
- O resultado é gravado por `sentinela_gravar`. Os eventos ficam em `sentinela_eventos`, uma vez por edital, e entram no histórico de cada processo que acompanha aquele edital.
- **Frequência das verificações:**
  - a cada 30 min, nos 3 dias antes do prazo das propostas e na semana seguinte;
  - a cada 1 h, se a compra está suspensa;
  - a cada 2 h, no restante;
  - a cada 12 h, mais de 30 dias depois do prazo;
  - a cada 24 h, se o edital saiu do PNCP.

  Quando a consulta falha, a espera dobra a cada tentativa, de 30 min até no máximo 6 h.

## Fontes de reserva (a verificação não depende de uma fonte só)

A API de consulta do PNCP (`/api/consulta/v1/.../compras`) é a única que traz situação e datas da compra, e chega a levar 20 a 40 s por compra. Em dezembro de 2026 isso fazia a Sentinela desistir aos 20 s e marcar "Falha ao consultar o PNCP".

- A consulta da compra tem até 50 s (limitada pelo tempo que resta na rodada).
- Se ela não responder, a verificação segue com:
  - a **lista de documentos** do PNCP (`/api/pncp/v1/.../arquivos`, responde em menos de 1 s), que detecta errata, esclarecimento, impugnação, ata e resultado;
  - a **compra guardada pela coleta no Turso**, se for mais nova que a foto anterior (situação, datas e valor);
  - a **foto anterior**, para o que nenhuma das duas trouxe.

  A foto fica com `fonte` = `coleta` ou `anterior` e o edital volta à fila em 30 min para a leitura completa.
- Se a lista de documentos falhar e a compra responder, mantém a lista anterior (sem aviso falso de documento novo ou retirado).
- Histórico e resultados fora do ar não contam como falha: ficam para a próxima verificação, com os dados guardados.
- A primeira leitura feita só com os documentos fica marcada `sem_compra`: quando a compra voltar a responder, a Sentinela não gera aviso falso de situação ou de datas.
- Só dá erro quando nada responde (compra, documentos e coleta ao mesmo tempo).

Nada disso exige login: tudo é público no PNCP. Chat e convocações de portais com login seguem pelo conector do Pregão ao Vivo, na sessão do próprio usuário.

## Quem é vigiado e limite por plano

- O processo precisa ter o número de controle do PNCP. Quem cria o processo pela tela de Oportunidades já vem com ele.
- A etapa não pode ser homologado, perdido nem desistência.
- A organização precisa ter o módulo **agentes** liberado (ou em teste para ela).
- O limite do plano (chave `sentinela` em **Planos e limites**) é de **processos vigiados ao mesmo tempo**, não de usos por mês. Os mais recentes têm preferência.
- Valores iniciais:

  | Plano | Processos vigiados |
  |---|---|
  | Teste grátis | 5 |
  | Essencial | 20 |
  | Profissional | 100 |
  | Assessoria | sem limite |
  | Cancelado | 0 |

  Na ficha do cliente dá para abrir exceção.

## Implantação

1. Aplicar `supabase/migrations/20261121000050_sentinela.sql`. Ela cria o agendamento no pg_cron.
   Para o acompanhamento por CNPJ, aplicar também as migrações posteriores, incluindo `20261125000005_sentinela_acompanhamento.sql`, antes de publicar a interface atualizada.
2. Publicar o código.
3. O módulo **agentes** precisa estar em "teste" ou "liberado" para a organização.
4. Para receber push, o usuário toca em "Ativar notificações" na tela de Avisos.

## E-mail da Sentinela (09/12/2026)

- **Quem decide:** o master liga o envio e escolhe o padrão em Master → Notificações e lembretes → E-mail da Sentinela (vem desligado). Cada usuário pode trocar para si em Configurações → Lembretes e avisos: padrão da plataforma, na hora, resumo diário ou não receber.
- **Quem recebe:** os membros da organização do processo (o mesmo público do push), só mudanças de nível médio ou alto e só de processos com monitoramento ligado.
- **Frequência:** "na hora" junta as mudanças a cada 10 minutos num e-mail só; o resumo diário sai uma vez por dia, no horário dos lembretes. Com o envio desligado, o acumulado é descartado (ligar não dispara uma enxurrada).
- **Como funciona:** um gatilho em `processo_eventos` guarda as mudanças em `licitaflow_sentinela.email_fila`; o pg_cron roda `licitaflow_sentinela.enfileirar_emails()` a cada 10 minutos e põe os e-mails na fila `notificacoes_envios` (origem `sentinela`), entregue pelo SMTP de Master → Integrações. Migração `20261211121000_sentinela_email.sql`; teste `scripts/test-sentinela-email.mjs`.

## Fora do escopo por enquanto

- Mudança item a item (item cancelado ou deserto).
- Portais que exigem login ou captcha. Só lemos o que é público no PNCP.


## Chat, canais e avisos

O chat público do Portal de Compras Públicas é consultado pela Sentinela quando o link de origem identifica a compra. A primeira leitura estabelece a referência sem alertar mensagens antigas. Novas mensagens recentes do órgão entram no histórico; convocações recebem atenção, sem interpretar prazo relativo como uma data válida. A consulta preserva o cursor anterior quando a fonte falha e marca listas parciais.

**Vigia do chat (Compras.gov.br).** O chat do pregoeiro no Compras.gov.br só é entregue a quem está logado (a página pública pede hCaptcha), então o servidor não consegue lê-lo sozinho. O programa Pregão ao Vivo resolve isso com a sessão do próprio usuário: depois do login na janela do portal (que pode ficar escondida), ele lê em rodízio o chat de **todas** as compras da lista "minhas participações", sem abrir a sala de cada uma (`desktop/src/vigiaChat.cjs`). O token nunca sai da página; só o corpo do chat volta ao programa. Frequência: a cada 2 minutos da meia hora antes da abertura até 12 h depois; 5 minutos em julgamento/diligência; 15 minutos no primeiro mês; 60 minutos depois; compras homologadas, revogadas ou anuladas saem do rodízio. O endereço do serviço de mensagens é aprendido do tráfego real da página na primeira vez que o portal mostra um chat; até lá, o programa testa os endereços conhecidos do `comprasnet-mensagem`. A primeira leitura de cada compra só guarda a referência (histórico de 24 h, aviso só do que tem até 30 minutos). Cada compra vira uma sessão `vigia` em `pav_sessoes` (não conta no limite de salas do plano e não liga a máquina de lances); as mensagens entram em `pav_eventos` e o gatilho avisa no sino e por push, com processo vinculado (respeitando o monitoramento) ou sem processo (o aviso leva ao Pregão ao Vivo). Migration `20261206150000_sentinela_vigia_chat.sql`.

Nos demais portais que exigem sessão autorizada, o programa de acompanhamento precisa estar aberto e autorizado na sala. O heartbeat identifica apenas “Conector online”; a interface não o usa como prova de leitura do chat. A ausência de leitura confirmada fica visível. Mensagens e convocações já capturadas pelo conector alimentam histórico e sino da organização, e uma fila privada com reserva e confirmação por aparelho envia o push. Sucesso em um aparelho não é reenviado quando outro falha. Histórico privado e canais validam o vínculo à organização; as RPCs da fila são exclusivas do serviço e exigem o token do agendador.

O agendador verifica pendências a cada minuto, respeitando a próxima consulta de cada fonte; chats públicos são revistos em torno de dois minutos. O sino da Sentinela e do Radar não depende da permissão de push nem do sucesso no aparelho, e respeita as preferências da conta. Isso não torna portais protegidos acessíveis sem a conexão autorizada.

## Está funcionando? (11/12/2026)

Master → Saúde do sistema → **Rotinas automáticas e bases de dados** mostra a Sentinela em uma frase ("Funcionando: 40 de 42 editais conferidos nas últimas 24 h"), com atrasados, erros, mudanças encontradas e a última execução da rotina. Se a rotina parar, o selo da Saúde do sistema acende no menu. Ver [saude-sistema.md](saude-sistema.md#rotinas-automáticas-e-bases-de-dados-11122026).

## Sessão do Compras.gov.br, estados do vigia e aviso repetido (20/12/2026)

**Por que o vigia "caía" e o portal pedia captcha.** O token do Compras.gov.br novo (`sessionStorage.accessToken`) vence
em minutos. A própria página renova sozinha quando recebe 401 (`PUT /comprasnet-usuario/api/v2/sessao/fornecedor/retoken`
com o `refreshToken` guardado nela), mas parada numa tela ela não chama nada. As leituras do vigia usavam o token direto
e, no primeiro 401 por vencimento, davam a sessão como encerrada. O celular então voltava ao login e entrava no laço
`compras → acesso-nao-autorizado → loginPortal → intro → compras` (a área antiga só passa a sessão ao portal novo uma
vez por login), até o cliente entrar de novo no gov.br, onde aparece o captcha.

- **Renovação pelo caminho do próprio portal** (`desktop/src/tokenPortal.cjs`, usado pelo chat, quadro e itens, no
  computador e no celular): renova antes de vencer (3 min) e, num 401, renova uma vez e repete. Uma renovação por vez
  na página. Só renovação **recusada** pelo portal (refreshToken vencido/encerrado) conta como login encerrado; falha de
  rede na renovação não derruba a sessão. Nada de senha, captcha ou outro cliente: é a sessão que o usuário abriu.
- **Manutenção a cada minuto**, mesmo sem leitura devida e mesmo com o celular de reserva (`manterSessao` no painel do
  celular, `manterSessao` em `desktop/src/main.cjs`). O celular publica em `pav_computadores.estado.sessao_portal` só os
  vencimentos (nunca o token).
- **Laço de login interrompido** (Sentinela 1.2.17, `VigiaService.kt`): depois de 2 voltas a "acesso não autorizado" em
  10 min, o app para de navegar sozinho e pede ao cliente "Validar conexão".
- O painel do celular vem do site (`/celular/`): a renovação chega ao celular com a publicação do site, sem APK novo.
  O laço interrompido precisa do APK 1.2.17; o computador precisa de uma versão nova do Pregão ao Vivo.

**Estados calculados pelo servidor** (`pav_vigia` → `estado`, migração `20261220120000_vigia_estados_avisos.sql`), sem
depender do aparelho conseguir avisar: `CONNECTED`, `DEGRADED` (logado, leituras falhando há 10 min),
`AUTH_REQUIRED` (aparelho ligado sem login válido), `DEVICE_OFFLINE` (sem sinal há 3 min), `DISCONNECTED` (nenhum
aparelho). O painel do Sentinela mostra o estado, há quanto tempo caiu, o último sinal e o botão de ação.
O servidor não afirma "captcha": ele só sabe que o portal pede login/validação.

**Aviso de desconexão repetido** (`licitaflow_pav.conferir_vigias`, pg_cron a cada minuto): confirmada a queda
(padrão 3 min estável), sai o primeiro aviso; depois repete a cada 3 min enquanto durar (10 vezes), então a cada 30 min,
das 7h às 21h. A repetição atualiza o mesmo aviso não lido do sino (não empilha) e o push usa a mesma etiqueta
(substitui na barra, com som). A volta gera "Conexão restabelecida". Master → Notificações e lembretes → **Aviso de vigia
desconectado** (liga/desliga e intervalos, `admin_vigia_avisos`); cada usuário desliga a repetição em Configurações →
Lembretes e avisos (`push_agentes_preferencias.sentinela_repetir`). Teste: `node scripts/test-pav-triade.mjs`.
