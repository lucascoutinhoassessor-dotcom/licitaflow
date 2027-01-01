# Saúde do sistema (Master → Saúde do sistema)

Página do painel master que confere o banco de dados e as configurações do LicitaForce, mostra o que está parado para os clientes e corrige sozinha o que for seguro.

## O que é conferido

- **Banco de dados.** Cada arquivo de `supabase/migrations/` é lido no servidor (`server/migracoes.js`). Para cada um, o servidor monta a lista de tabelas, colunas, funções, índices, gatilhos, regras de acesso (RLS) e restrições que ele cria. Depois confere se esses objetos existem em produção.
  - **Não aplicada:** nada do arquivo existe no banco. Pode ser aplicada com segurança.
  - **Meio aplicada:** só parte existe. Nunca é reaplicada sozinha; precisa de olhar humano (o painel mostra o que falta e o botão "Copiar SQL").
  - Arquivos que só alteram dados ou recriam objetos já existentes não têm o que conferir e ficam de fora.
- **Configurações.** E-mail (SMTP), Asaas, IA dos agentes, Assistente, push, Turso, `CREDENCIAIS_CHAVE` e `PORTAL_TRANSPARENCIA_CHAVE`. Cada item diz o que falta e tem o link para a tela onde se corrige.
- **Falhas encontradas pelos clientes.** Quando o app de um cliente esbarra numa tabela, função ou coluna que não existe no banco, ele avisa o servidor sozinho (no máximo uma vez a cada 10 minutos por aparelho). O aviso aparece aqui com o número de vezes.

Sem a chave de acesso, a conferência do banco é **parcial**: só tabelas e colunas, pela API pública do Supabase. Com a chave, é **completa**.

## Correção automática

1. No Supabase, abra **Account → Access Tokens → Generate new token**, com a conta dona do projeto. Dê um nome, por exemplo "LicitaForce saúde".
2. Cole a chave (`sbp_...`) em Master → Saúde do sistema → **Correção automática** → **Salvar chave**.
   - A chave é conferida no Supabase antes de ser salva.
   - É guardada cifrada (AES-GCM, com `CREDENCIAIS_CHAVE`) e nunca volta para a tela; só os 4 últimos caracteres aparecem.
   - Se a tabela `plataforma_saude` ainda não existir, ela é criada nesse momento (migração `20261208090000_saude_plataforma.sql`).
3. **Corrigir agora** aplica as atualizações que faltam, em ordem, cada uma numa transação. Se uma falhar, nada dela fica pela metade, e as seguintes não são aplicadas.
4. Com **Corrigir sozinho** ligado, o servidor aplica o que faltar de hora em hora (minuto 41, na mesma ronda do vigia das cargas, sem ninguém com o painel aberto), quando o painel master é aberto (a cada 30 minutos) e quando um cliente esbarra numa função sem a atualização. Nesse caso, a tela do cliente recarrega os dados e mostra "Ajustamos o sistema automaticamente". Há um intervalo mínimo de 5 minutos entre correções.

### Quando a chave vence

Chave recusada não derruba a página nem as verificações:

- Se houver `SUPABASE_ACCESS_TOKEN` na Vercel além da chave do painel, o servidor passa para a outra sozinho e mostra qual foi recusada.
- Sem reserva, a conferência cai para a parcial, nada é corrigido, e o quadro **Correção automática** mostra "Chave recusada" com o campo para colar a nova.
- A ronda de hora em hora avisa os masters (sino e push, com e-mail de reserva), no máximo uma vez por dia.
- Se a API de gestão só estiver fora do ar, a leitura é repetida uma vez e a conferência daquela rodada fica parcial. Não é preciso trocar a chave.

O sistema não consegue renovar a chave sozinho: só o dono da conta gera uma nova no Supabase.

Toda correção fica registrada em **Logs** (tipo `correcao`, ou `incidente` quando falha) e na **Auditoria**.

## Variáveis opcionais na Vercel

| Variável | Para quê |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Alternativa a colar a chave no painel. A chave do painel tem prioridade; esta vira reserva. |
| `SUPABASE_PROJECT_REF` | Só se o `SUPABASE_URL` for um domínio próprio. Normalmente o projeto é identificado pelo endereço `<ref>.supabase.co`. |
| `SAUDE_AUTOCORRECAO=1` | Liga a correção automática enquanto a tabela `plataforma_saude` ainda não existe. |

A função `api/usuarios.js` leva a pasta `supabase/migrations/` no deploy (`includeFiles` em `vercel.json`) e tem até 60 s por chamada. Uma correção usa no máximo 40 s; o que sobrar continua na próxima.

## Telas que quebravam com resposta vazia

As telas Visão geral, Relatórios, Financeiro e Pregão ao Vivo (master), Radar, Sentinela e Análise de empresa (cliente) agora mostram uma mensagem com "Tentar de novo" quando o banco devolve vazio (função antiga ou atualização pela metade), em vez de "Esta tela teve um problema".

## Rotinas automáticas e bases de dados (11/12/2026)

No fim da Saúde do sistema, o painel **Rotinas automáticas e bases de dados** responde "está funcionando?" sem abrir o Supabase:

- **Sentinela:** quantos editais ela vigia agora (processos em andamento, módulo liberado, limite do plano), quantos conferiu nas últimas 24 h, quantos estão atrasados (conferência vencida há mais de 1 h) ou com erro na última leitura, mudanças encontradas em 24 h e 7 dias, e o último erro.
- **Bases de dados:** data mais recente de cada base. Oportunidades (coletor de editais), catálogo de materiais e serviços, contratos e fornecedores vêm do banco; Análise de mercado, Contratações futuras (PCA) e participações das empresas são arquivos publicados com o site, e a data é lida desses arquivos no build (`__BASES_ESTATICAS__`, em `vite.config.ts`). O histórico de preços consulta o Compras.gov ao vivo.
- **Rotinas agendadas:** cada rotina do pg_cron (`licitaflow-*`) com a frequência, a última execução e as falhas das últimas 24 h. "Parada" = sem execução há mais de três intervalos (mínimo 20 min; 26 h para as diárias). O banco guarda só o último dia de execuções, então uma rotina semanal sem execução no dia fica neutra.

Rotinas paradas e a Sentinela parada somam no selo da Saúde do sistema no menu do master. Leitura pela função `master_rotinas()` (migração `20261211130000_rotinas_status.sql`, só o master; teste em `scripts/test-rotinas.mjs`); regras em `src/lib/rotinas.ts`.
