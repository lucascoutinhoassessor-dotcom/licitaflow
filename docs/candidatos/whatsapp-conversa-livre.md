# Conversa livre no WhatsApp (grupo individual)

Evolução do piloto do #244. Continua restrita a Oportunidades, ao grupo exato com duas pessoas
(cliente e número de serviço) e às mesmas conferências de identidade, permissão, cota e revogação.

## O que muda

- **Entendimento** (`server/centralConversa.mjs`): interpreta localmente, sem IA nem custo, produto,
  estado, capital ou município, período, modalidade, esfera e faixa de valor em frases livres;
  complementos como “e em MG?”, “até 20 mil” e “só dispensa”; “link do segundo”; saudações e ajuda.
- **Nunca adivinha** pedidos que não cabem nos filtros (dois estados, “depois de amanhã”, exclusões).
  Eles seguem para o planejador gratuito, somente se o Master o habilitou. Sem ele, o assistente
  explica como pedir. Antes, qualquer frase fora de dois formatos ficava sem resposta.
- **Assuntos internos** (certidões, agenda, finanças, funil...) recebem o link autenticado, sem consulta.
- **Autorização sem prazo**, dada e revogada pelo Master.
- **Cota**: a autorização temporária permite só 3 perguntas por dia; a contínua usa o limite diário
  definido para o assistente da empresa. Saudações também contam.
- **Contexto**: o produto e o município pesquisados ficam até 24 h na memória da conversa, em formato
  restrito. A revogação apaga. Sem a migração, o assistente volta a perguntar o produto a cada complemento.

## Ordem para ativar

1. Publicar o servidor. Sozinho, já melhora as frases que a ponte atual encaminha.
2. Aplicar `whatsapp-autorizacao-continua.sql`. Ela confere a versão instalada das funções e, se
   for diferente da esperada, desfaz tudo e informa.
3. No Master: revogar a autorização atual, **Autorizar sem prazo** e **Vincular piloto**.
   Conferir antes o limite diário do assistente.
4. Atualizar `consultora.mjs` no computador da ponte com `scripts/consultora-docker.mjs`, incluir
   `LF_PONTE_CENTRAL_CONVERSA=1` em `.env.consultora` e rodar `docker compose up -d --no-deps consultora`.

Para voltar atrás: retirar `LF_PONTE_CENTRAL_CONVERSA` ou revogar no Master.

## Transporte do grupo piloto

A Evolution 2.3.8 usa o armazenamento da mensagem na recuperação nativa e não expõe o recibo individual de grupo no webhook atual. `scripts/evolution-grupo-transporte.cjs` acrescenta cache em memória por até dez minutos para textos enviados no grupo verificado e registra o recibo individual por uma referência de correlação. Os textos e identificadores dos participantes ficam fora dos logs.

Gere o bundle com `node scripts/evolution-grupo-transporte.cjs <main-original.js> <main-candidato.js>`. O script exige o checksum da Evolution 2.3.8 validada. O módulo deve ficar em `/evolution/dist/lf-grupo-transporte.cjs`. Configure `/evolution/lf-grupo-transporte.json` com `grupo`, `instancia` e os `destinatarios` verificados, com acesso restrito ao contêiner. Preserve o bundle original para rollback. Se o contêiner for recriado, valide novamente o checksum e a audiência antes de reaplicar.

## O que não resolve

A Evolution e a ponte ainda rodam no computador do escritório: com ele desligado, não há atendimento.
Esses dois serviços precisam passar para um servidor sempre ligado.

## Ensaios

`node --test scripts/central-conversa.test.mjs scripts/central-relay-handler-checks.mjs` e
`node scripts/central-whatsapp-individual-fixture.mjs`, com banco local e sem envio real.
