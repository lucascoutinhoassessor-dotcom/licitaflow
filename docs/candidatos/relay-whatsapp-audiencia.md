# Candidato local: ponte individual da Central

Não é migração, instalação, deploy ou ativação. Nenhuma alteração na assinatura do webhook da Consultora.
O comando piloto começa em `Central:` no grupo exato; sem a flag local, o legado continua intacto.
A ponte não envia pergunta a receptor sem negociação `completa-v1`. Para o servidor, o
número conectado precisa coincidir com a configuração independente e com `consultora_acesso.dono`,
não com um valor que a ponte ou o navegador possa escolher. A audiência integral é exatamente
esse número e o único usuário autorizado, associado ao autor. Não remover da lista membros
desconhecidos ou aceitar grupos com terceiro participante. Se a identidade só vier como LID sem
telefone verificável, falhar fechado. Não usar o próprio dispositivo conectado como autor.

## Evolution 2.3.8, upstream fixado

- [Controller de instância](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/controllers/instance.controller.ts#L1795-L1837)
  vincula a consulta da instância ao escopo da chave e retorna `instanceInfo`.
  [Monitor](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/services/monitor.service.ts#L86-L124)
  devolve os registros da instância. O [serviço Baileys](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts#L467-L495)
  persiste `ownerJid` a partir da conta conectada e `connectionStatus=open`. Não confundir com o
  dono do grupo. Não registrar o conteúdo bruto retornado por `fetchInstances`.
- [Consulta de grupo](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts#L4411-L4439):
  `findGroup` consulta `groupMetadata`, preserva o roster e devolve o tamanho. A ponte valida
  identidade e composição antes do acesso inicial e novamente antes de enviar.
- [Recibos](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts#L1922-L1940):
  o evento individual de Baileys é consumido para atualização interna, sem webhook fiel de
  recibo individual. A ponte desta versão não assina eventos de recibo nem transforma
  `messages.update` ou ACK em entrega. O servidor também não aceita recibos por padrão.
  A prova de recibo na fixture simula um transporte futuro autenticado com identidade explícita
  do destinatário e UUID/ID de mensagem aceito, não comprova entrega real.

## Ensaios

`node --test scripts/central-relay-handler-checks.mjs` e
`node scripts/central-whatsapp-individual-fixture.mjs`, em cópia isolada com PGlite,
sem serviços reais. A fixture cruza o seletor do webhook, a ponte, a rota `/api/push` e
os grants/cotas/recibos SQL, sem acesso por cliente ou pelo navegador real.
