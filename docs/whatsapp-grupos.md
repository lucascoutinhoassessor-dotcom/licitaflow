# WhatsApp com grupos automáticos

Master → **WhatsApp e grupos** (`/master/whatsapp`).

Um número comum de WhatsApp, conectado por QR Code, cria um grupo para cada empresa cliente. Entram no grupo as pessoas da empresa (pelo celular do perfil) e o celular do master, que fica como administrador. As mensagens da IA de engajamento vão também para esse grupo, e o master pode mandar mensagens para um grupo ou para todos.

O esquema veio do Onix Burger (Evolution API: instância, QR Code, status, envio). A parte de grupos foi escrita aqui.

## Peças

| Onde | O quê |
| --- | --- |
| Oracle Cloud (grátis) | Evolution API + Postgres + Caddy (HTTPS) — `scripts/oracle-evolution/instalar.sh` |
| `supabase/migrations/20261223120000_whatsapp_grupos_plataforma.sql` | `whatsapp_config`, `whatsapp_grupos`, `whatsapp_envios`, gatilho da IA de engajamento, painel, pg_cron `licitaflow-whatsapp-grupos` (a cada 10 min) |
| `server/evolution.js` | Cliente da Evolution e rodada do agendador (`processarWhatsapp`) |
| `server/whatsappMaster.js` | Ações do master `wpp_*` em `/api/push` |
| `src/pages/master/WhatsappGrupos.tsx` | Tela do master |

Fluxo: a IA de engajamento marca uma mensagem como `enviada` → o gatilho põe o texto na fila `whatsapp_envios` (se o WhatsApp estiver ligado, com "mandar a IA de engajamento" marcado e o grupo da empresa ativo) → o banco chama `/api/push {acao:'whatsapp-grupos'}` com o token do agendador → a Vercel cria os grupos que faltam (no limite por hora), coloca gente nova nos grupos e entrega a fila devagar. O agendador de 10 em 10 minutos só chama a Vercel quando há trabalho.

## Controle do master

- **Chave geral**: desligada, nada é criado nem enviado.
- **Criar grupos automaticamente**: toda empresa ativa (não suspensa, não cancelada) com pelo menos um celular ganha um grupo. A opção "incluir contas em teste grátis" decide se o plano `trial` entra.
- **Grupos novos por hora** (padrão 4): contra bloqueio do número.
- **Mandar a IA de engajamento nos grupos**.
- **Seu WhatsApp**: entra em todos os grupos como administrador.
- **Nome do grupo** e **boas-vindas** (com `{empresa}`).
- Por empresa: criar agora, mensagem, testar, pôr gente nova, pausar/retomar, "nunca criar" e remover (o número sai do grupo, e a criação automática não recria).
- Mensagem para todos os grupos (entra na fila).
- Histórico das últimas 100 mensagens.

## Instalar na Oracle Cloud (grátis)

1. Crie a conta em oracle.com/cloud/free. Eles pedem cartão só para verificar a identidade e não cobram no plano Always Free. Escolha a região **Brazil East (São Paulo)** ou **Vinhedo**. A região não muda depois.
2. **Computação → Instâncias → Criar instância**
   - Imagem: **Canonical Ubuntu 24.04** (ou 22.04).
   - Forma: **VM.Standard.A1.Flex** (Ampere), com 1 OCPU e 6 GB de memória. Se aparecer "sem capacidade", rode `scripts/oracle-evolution/conseguir-maquina.sh` no Cloud Shell da Oracle: ele tenta até haver vaga. A **VM.Standard.E2.1.Micro** tem só 1 GB, pouco para a Evolution.
   - Rede: deixe criar a VCN, com IP público.
   - Chave SSH: baixe a chave privada.
3. **Abrir as portas 80 e 443**: na página da instância → Sub-rede → Lista de segurança padrão → *Adicionar regras de entrada*: origem `0.0.0.0/0`, TCP, porta de destino `80`. Repita para a `443`.
4. **Entrar na VM** (PowerShell do Windows):
   ```powershell
   ssh -i C:\caminho\da\chave.key ubuntu@IP_DA_VM
   ```
5. **Instalar**: copie o script do seu PC para a VM (PowerShell, na pasta do projeto) e rode lá:
   ```powershell
   scp -i C:\caminho\da\chave.key scripts\oracle-evolution\instalar.sh ubuntu@IP_DA_VM:~
   ```
   ```bash
   sudo bash instalar.sh
   ```
   No fim o script mostra o **endereço** (`https://IP-COM-TRACOS.sslip.io`) e a **chave**.
6. No LicitaForce → Master → **WhatsApp e grupos**: cole o endereço e a chave, salve e clique em **Gerar QR Code**. No celular do chip: WhatsApp → Aparelhos conectados → Conectar um aparelho.
7. Preencha o seu WhatsApp, clique em **Enviar teste**, crie o grupo de uma empresa à mão para conferir e só depois ligue a criação automática.

A Evolution fica fixa na 2.3.8, porque a 2.4 exige cadastro de licença. A chave fica em `/opt/evolution/.env`.

## Hospedagem gratuita, sem PC e sem ponte (recomendado)

A Evolution fica no Render e a sessão do WhatsApp no banco do Neon. A cada mensagem, a própria Evolution chama
`/api/push` com uma senha derivada da chave do servidor, e o site responde (`server/whatsappDireto.mjs`). Não há
Docker, túnel nem ponte. Conferências de grupo, participantes, autorização e cota são as mesmas da ponte.

1. **Neon** (neon.com): entrar com GitHub, criar um projeto e copiar a *Connection string* com *Connection pooling* desligado.
2. **Render**: abrir `https://render.com/deploy?repo=https://github.com/lucascoutinhoassessor-dotcom/licitaflow`,
   entrar com GitHub, colar a string em `DATABASE_CONNECTION_URI` e confirmar. A primeira subida leva alguns minutos.
3. **Master → WhatsApp e grupos**: colar o endereço `https://….onrender.com` e a chave
   (Render → Environment → `AUTHENTICATION_API_KEY`), salvar e clicar em Gerar QR Code. No celular, remover antes o
   aparelho antigo em Aparelhos conectados: com os dois ativos, a ponte do PC também responderia.
   Ao conectar, a tela confirma “Respostas do assistente: ligadas”.
4. **Supabase**: aplicar `docs/candidatos/whatsapp-manter-acordado.sql`, para o plano gratuito não dormir.

Medido em 23/12/2026 com a imagem 2.3.8 limitada a 512 MB e 0,1 CPU: cerca de 135 MB em repouso, pico de 251 MB,
135 s para subir, e instância e webhook preservados após recriar o contêiner sem disco. Não foi medido com uma conta real
do WhatsApp conectada. O plano gratuito pode reiniciar o serviço e mudar de regras.

Com endereço `trycloudflare.com` (PC), o Master não altera o webhook: a ponte continua responsável.

## Cuidados

- **Não é a API oficial.** Use um chip dedicado. Se o número for bloqueado, conecte outro chip e recrie os grupos. Os grupos antigos continuam com você como administrador.
- O celular do chip pode ficar desligado depois de conectado, mas o WhatsApp desconecta aparelhos que passam ~14 dias sem o celular entrar na internet.
- Números que bloqueiam "quem pode me adicionar a grupos" não entram direto. O grupo é criado mesmo assim, e o link de convite aparece na tela.
- A Z-API da Mentoria (`server/zapi.js`) continua em espera e não tem relação com esta tela.

## Evolution no PC (sem servidor na nuvem)

Em 19/12/2026 a Oracle estava sem máquina grátis em São Paulo, e o Google Cloud pedia pagamento antecipado. Por isso a Evolution do LicitaForce roda no PC do master, em Docker, na pasta `C:\Users\Lucas\licitaforce-whatsapp`:

- `evolution` (v2.3.8: a 2.4 exige cadastro de licença) e `postgres`;
- `cloudflared`: túnel rápido da Cloudflare (`*.trycloudflare.com`), sem conta. O endereço muda a cada reinício;
- `avisa`: lê o endereço do túnel e chama `/api/push {acao:'whatsapp-endereco', url}` com o cabeçalho `apikey` igual à chave da Evolution. O servidor só troca `whatsapp_config.url` se a chave bater com a guardada e o endereço novo responder com ela.

O Avast do PC intercepta o HTTPS, então `ca-bundle.crt` = certificados públicos + raiz "Avast Web/Mail Shield Root", montado nos containers `cloudflared` e `avisa`. O ngrok não funciona nesse PC (o Avast troca o certificado próprio dele).

Tudo tem `restart: unless-stopped` e sobe quando o Docker Desktop abre (Settings → General → "Start Docker Desktop when you sign in"). Com o PC desligado, as mensagens esperam na fila `whatsapp_envios`.

## Consultora nos grupos

Em Master → WhatsApp e grupos, selecione a empresa em Consultora no grupo. Ative as respostas apenas nos grupos autorizados. A prévia consulta os dados e o provedor de IA sem publicar no WhatsApp. A rotina diária continua sob controle de IA de engajamento.

- No grupo, escreva “IA, que oportunidades estão sem análise?” ou “LicitaForce, quais são os próximos prazos?”. Para solicitar atendimento humano, escreva “IA, falar com atendente”. Desmarque Atendimento humano no Master para retomar.
- Cada empresa tem seu próprio limite diário (20 por padrão), assuntos e histórico dos últimos 30 dias. Só as chamadas explícitas entram no histórico. A resposta é visível a todos os membros do grupo. Avise os participantes antes de habilitar. Evite documentos pessoais no chat.
- Uma pergunta é ignorada se houver participante desconhecido, grupo pausado, conta suspensa, teste encerrado, limite esgotado ou autorização ausente. A consultora usa a IA dos agentes com as liberações existentes. Quando a IA falha, tenta mostrar dados diretamente. As exigências vêm de trechos conferidos do Leitor ligados a processos ativos. Minutas precisam de revisão.
- Para restaurar a ponte no PC, copie scripts/consultora-compose.yml para docker-compose.override.yml junto ao Compose do LicitaForce e scripts/consultora-docker.mjs para consultora.mjs. Preserve o arquivo local .env.consultora com CONSULTORA_TOKEN (32 bytes aleatórios em hexadecimal). Só a impressão digital SHA-256 da cadeia hexadecimal fica em consultora_ponte.assinatura. Nunca versione credenciais.
- Rode docker compose up -d --no-deps consultora. O serviço usa a rede interna sem publicar porta, habilita MESSAGES_UPSERT, desmarca groupsIgnore e recusa substituir webhooks alheios. A verificação de participantes usa a lista atual da Evolution e os números da empresa, do administrador e do aparelho conectado. Se o número ou o grupo mudar, confira o vínculo e as permissões antes de reativar.

## Limite de perguntas do assistente do grupo individual

Master → WhatsApp e grupos → Central de Inteligência por grupo → Assistente deste grupo mostra a empresa ligada ao grupo,
o uso de hoje e o que impede as respostas. O limite vai de 1 a 60 por dia. Salvar ali também desliga as notificações
proativas, que bloqueiam as respostas do grupo. O limite da Consultora é outro e não vale para este assistente.

## Dados da empresa no assistente do grupo individual

Certidões, agenda, processos e finanças respondem no WhatsApp só depois de aplicar
`docs/candidatos/whatsapp-dados-empresa.sql` (os nomes das empresas da própria conta respondem logo depois, sem ligar nada; para ensinar
jeitos novos de perguntar, veja `scripts/central-frases.mjs`) e ligar cada assunto em Master → WhatsApp e grupos →
Dados da empresa no WhatsApp. Cada assunto nasce desligado, vale para a pessoa autorizada naquela empresa e
continua sujeito ao plano. Finanças exige dono ou administrador. Tudo é somente leitura.
A contagem de empresas do LicitaForce responde apenas a administradores da plataforma.

### Conversa com IA no grupo individual

Com uma conexão ativa em Master → IA dos agentes (e, no Gemini, a empresa autorizada), a IA conduz toda a conversa
(`server/centralAgente.mjs`): lê o histórico, chama uma ou várias ferramentas e escreve a resposta. Cada resposta conta
uma vez no limite mensal da conexão e pode fazer até cinco chamadas ao provedor. Na fila de IAs, a próxima assume quando
uma falha. Sem IA, sem limite ou com falha, as regras locais respondem ao que é comum.

- **Dados da empresa:** só os assuntos liberados no Master chegam à IA. CPF, telefone e e-mail digitados vão ocultos.
- **Ações:** incluir no funil (assunto Processos), criar tarefa e compromisso (assunto Agenda). A IA prepara, a pessoa
  confirma na mensagem seguinte e o banco confere papel, liberação e limite do plano. Quem é leitor não altera nada.
- **Supabase:** aplicar `docs/candidatos/whatsapp-conversa-ia.sql` para memória de 7 dias, ações e o registro das últimas
  mensagens no Master. Sem ele, a memória é curta e as ações ficam indisponíveis.
- **Nada em silêncio:** mensagem do computador, temporária ou atrasada até uma hora é respondida; áudio e arquivo recebem
  um pedido para escrever. Textos do sistema levam um sinal invisível, para ele não responder a si mesmo.
- **Edital:** se o Leitor ainda não leu, os documentos do PNCP são abertos na hora e só os trechos do assunto vão para a
  IA, com a página. PDF digitalizado é lido da imagem pela mesma
  IA (exige Gemini, Claude ou ChatGPT na conexão) e edital em ZIP é aberto; Word e planilha não. A leitura pode passar de um minuto.
- **Espera:** passou de 7 segundos, o grupo recebe um aviso de que a análise está em andamento.
- **Gemini lento ou sobrecarregado:** depois de 6 segundos, o próximo modelo marcado na conexão começa em paralelo e vale o
  primeiro que responder. Marque ao menos três, incluindo um Flash Lite.
- **Falha da IA:** o Master mostra o motivo (limite do provedor, sobrecarga, demora, chave ou resposta vazia).
- **Ainda não:** grupos com mais de duas pessoas, áudio, concorrentes, fornecedores, metas e preços por descrição.

### Vigia da conexão

`server/whatsappVigia.mjs` confere a Evolution hospedada: estado ao vivo e uma consulta a um grupo, que só responde com o
WhatsApp de verdade conectado. Sem resposta, ou sem nenhuma mensagem por 2 horas (6 à noite), a conexão é refeita sozinha.
Se não voltar em 30 minutos, os administradores da plataforma recebem aviso no celular. Roda de hora em hora junto do vigia
das cargas e a cada 10 minutos com a migration `20261225030000_vigia_whatsapp.sql`. "Conferir conexão" no Master faz o mesmo na hora.
