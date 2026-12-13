# Revisão das pendências do Claude — 28/11/2026

Base: main `93295ea`. Cópia de trabalho desta revisão: `revisao-claude`.

## Gemini, Claude e ChatGPT

O prefixo AQ. também identifica as chaves de autorização do Google AI Studio. Ele não determina que uma chave pertença à Vertex AI. A conexão agora tenta primeiro a Gemini API, inclusive quando um projeto ficou salvo pela orientação anterior. O projeto e a região continuam disponíveis para as alternativas Vertex.

Referência: https://ai.google.dev/gemini-api/docs/api-key

Uma conexão só substitui a chave ativa depois que um modelo responde. As recusas exibem a causa retornada pelo provedor, em vez de pedir automaticamente outra chave ou um projeto. Os adaptadores dos três provedores têm testes de conversa e execução de ferramentas com respostas simuladas. A verificação real das credenciais depende da sessão autenticada do cliente em Minha IA → Conexões → Testar conexão; testes simulados não comprovam saldo, permissões ou disponibilidade de uma chave real.

As ações do chat atualizam tarefas, prazos, processos e histórico sem exigir recarregar a página. As tarefas do processo passam a ter títulos em negrito, descrições maiores, borda colorida e estado escrito por extenso.

O robô desaparecia quando o módulo `agentes` era marcado como `em_breve`. O assistente pessoal (chat e cadastro de chave própria) passa a ser independente dessa página, tanto na interface quanto na API, mantendo a verificação de vínculo com a organização e as permissões RLS. A liberação dos agentes da plataforma continua sob controle do master.

O teste de expiração de acesso agora usa a data de Brasília na preparação dos dados, como a regra em produção; `current_date` em UTC gerava cinco falsas falhas depois das 21h de Brasília.

## Pregão ao Vivo 0.2.6

Links do próprio Compras.gov reutilizam a janela existente. Popups de autenticação continuam permitidos e também são monitorados; a máquina executa na janela que recebeu os eventos da sessão. O programa verifica apenas a presença do token na página, sem ler ou guardar seu valor para reconhecer o login.

O cliente deixa de definir o intervalo. A avaliação reage aos eventos e confere o estado a cada 250 ms, sem fazer chamadas de coleta adicionais. Para cobrir a melhor oferta, respeita o intervalo mínimo informado pela sala, com referência padrão de 3 segundos. Não reenvia o mesmo lance enquanto a classificação estiver desatualizada. Mantém mínimo do cliente, variação do item, uma solicitação por vez, simulação inicial e parada após três recusas.

Referência de distinção entre lances intermediários (20 s) e cobertura da melhor oferta (3 s): https://www.gov.br/cgu/pt-br/acesso-a-informacao/licitacoes-e-contratos/licitacoes/tipos/pregao/exercicios-anteriores/2017/pregao-no-15-2017/edital-publicado-comprasnet-bid-microcomputadores.pdf

A validação local usa simulação. Uma disputa real e o fluxo gov.br exigem conferência na conta do usuário; não são comprovados pelos testes automatizados.

## Verificações reais e complementos

Na sessão autenticada do cliente em produção, o Gemini respondeu OK usando `gemini-3.6-flash`. Os diagnósticos de Claude e ChatGPT reconheceram as conexões, mas os provedores recusaram gerar texto por saldo insuficiente nas APIs. Não houve troca das chaves ou ativação de outro provedor.

No pedido completo de prospecção, o Google retornou 429 mencionando billing, e o tratamento antigo confundiu isso com falta de crédito. 429 genérico passa a ser tratado como cota, com a mensagem real do Google. A comparação com `CallBotAI/src/lib/llm.ts` mostrou que o CallBot prioriza `gemini-3.5-flash-lite`; o fallback do LicitaForce passa a priorizar Flash Lite atual quando anunciado na lista de modelos da própria chave.

A voz preserva agora o modelo Flash atual validado pela conversa. A expressão anterior descartava qualquer versão numérica de Flash e forçava o 2.5. O chat também passa a apresentar cartões com número, órgão, portal, valor, encerramento, controle PNCP e links vindos da ferramenta de busca.

Em Funcionalidades, o módulo fica identificado como Pregão ao Vivo dentro de Disputa. O painel master agrega usuários e horários das sessões acompanhadas e uma agenda dos processos dos próximos 30 dias, incluindo equipe, responsável e portal, com horário explícito de Brasília. Ausência de sinal recente não é apresentada como garantia de segurança para atualizar.

## Modelos, conexões da plataforma e tarefas

A revisão seguinte adiciona `/master/ias`: Gemini, ChatGPT e Claude com chaves cifradas, consulta de modelos do provedor, modelo padrão, lista liberada, ativação com teste real e limite mensal por organização. O cadastro é vazio inicialmente; nenhuma chave particular de cliente é copiada para a plataforma. Os clientes escolhem essas conexões em Minha IA. Somente owner/admin altera a preferência da organização; o fallback respeita os modelos liberados. Reservas atômicas impedem ultrapassar a cota em chamadas simultâneas; erros devolvem a vaga.

Minha IA consulta automaticamente os modelos por chave, incluindo paginação de Gemini e Claude, com cache separado por organização, provedor e revisão da chave. O áudio da conexão OpenAI da plataforma usa o reconhecimento do navegador, sem chamar um modelo de transcrição fora da lista liberada.

Tarefas passam a abrir detalhes editáveis ao clicar no título ou em Abrir detalhes. A nova página `/app/tarefas` inclui tarefas sem processo. Tarefas criadas pelo robô retornam link direto para o detalhe; tarefas criadas pelo formulário abrem o detalhe imediatamente. A rota do processo aceita `aba=tarefas&tarefa=...`.

Validação: suíte completa com 647 testes Vitest, scripts de banco e demais verificações; testes adicionais de transcrição e modelos; build aprovado; lint sem erros (27 avisos existentes). A migração da plataforma foi aplicada e as permissões verificadas no Supabase. Os avisos de RLS sem políticas das três tabelas privadas são intencionais: os papéis cliente/anônimo não têm acesso e apenas o servidor opera essas tabelas.

O bloqueio do Avast não foi declarado resolvido. O workflow passou a exigir certificado e verificar assinaturas antes de publicar novas versões desktop. Falta configurar um certificado válido; detalhes em [assinatura-windows.md](assinatura-windows.md).

## Separação dos agentes e assistente — revisão em andamento

Solicitação do titular: conexões distintas para agentes nativos e robô; controle master de uso, franquia do plano e pacotes adicionais; tarefas com check e progresso por oportunidade. Implementação comercial começa desativada, sem preços ou créditos inventados. Cada pedido do robô, planejamento ou transcrição consome um crédito; ferramentas da resposta não geram créditos separados. Falhas devolvem o crédito. Pagamentos em sandbox não liberam saldo, confirmações são idempotentes e estornos removem o pacote. Margens dos pacotes são projeções sobre custo informado, não lucro líquido.

Próxima etapa solicitada, ainda pendente: acompanhamento das tarefas pela IA com datas e exigências do edital; revisão mobile de todas as telas, incluindo palavras quebradas como “Conferido”; filtros com seleção vazia significando todas as opções e seleção explícita restringindo junto da palavra-chave; ampliar modalidades e oportunidades reais futuras, inclusive de outros portais quando houver fonte disponível.

Pregão ao Vivo pendente nesta etapa: uma janela principal, autenticação visível quando necessária e acompanhamento oculto após autorização/login; revisar interface, medir latência, impedir envio com sessão incerta, dados antigos, duplicidade ou preço fora do limite. Nenhuma promessa de vitória ou ausência absoluta de falhas. Regras/intervalos do portal devem ser respeitados e validados antes de habilitar envio real. Outros portais só serão liberados após validação de cada integração.

Ao concluir essas etapas, o titular solicitou executar 15 milhões de cenários simulados do Pregão ao Vivo e registrar cobertura, sementes, falhas e limites. Não executar lances reais nessa bateria. Essa etapa ainda não foi iniciada.

## Segunda etapa — filtros, preparação e fontes reais

Filtros vazios passam a significar todas as opções, tanto no Turso quanto no Postgres. A seleção explícita restringe a consulta junto da palavra-chave, e “Outros” não inclui portais que não foram selecionados. A interface mantém as modalidades sem marcação, expandindo para as liberadas pelo master somente ao consultar. Sem modalidade liberada, a busca não amplia acesso.

Checks e barras de progresso já foram publicados em `b36a5bb`. A preparação da oportunidade passa a conferir tarefas e datas enquanto a tela está aberta, e o cliente pode ativar reavaliação pela IA quando os dados mudam. A análise usa a conexão do robô, informa o consumo e não cria tarefas nem muda etapas automaticamente. O texto distingue conclusão declarada pelo cliente de prova de atendimento ao edital. A análise não funciona em segundo plano com o aplicativo fechado.

A coleta agora complementa o endpoint de propostas abertas com publicações dos últimos oito dias em todas as modalidades, mantendo cursores e limites da rodada. Na conferência real de 29/11/2026, a lista pública do PCP informou 248 registros em 21 páginas, e a API do PNCP informou 449 credenciamentos publicados entre 22 e 29/11. Fonte PCP: `https://www.portaldecompraspublicas.com.br/processos?filtroEspecial=&pagina=1&status=4`; fonte PNCP: `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=20261122&dataFinal=20261129&codigoModalidadeContratacao=12&pagina=1&tamanhoPagina=50`.

Foi encontrada e corrigida uma omissão real no PCP: o parser truncava a busca do cartão a 4.000 caracteres e perdia o processo 23/2026, cujo número estava a 4.030 caracteres do link. Após a correção, os 12 processos da página foram lidos; antes eram 11. A indicação de “sem propostas” é um retrato da última consulta pública do PCP, não é presumida para outros portais. O limite incremental de páginas foi ampliado, e processos cuja abertura já passou deixam de ser mostrados com tolerância artificial de uma hora.

Badges e abas preservam palavras inteiras; a referência ao trecho do edital pode quebrar entre elementos sem cortar “Conferido”. Validação mobile visual e revisão do desktop ainda seguem em andamento.

## Arquivos anteriores preservados

As pastas antigas e os arquivos não publicados do Claude permanecem intactos. Em `C:/Users/Lucas/Projects/lf-portais`, os conectores genéricos de outros quatro portais estavam em desenvolvimento, com leitura baseada em nomes prováveis de campos e sem validação em salas reais. Não foram incluídos nesta publicação de correções.

Evite publicar diretamente as cópias antigas `app`, `publish-*` e a pasta principal desatualizada do Claude: use a main atual do GitHub para preservar as alterações já integradas.

## Atualização de 29/11 — coleta, mercados e testes

O pedido de simulação foi reduzido de 15 milhões para 1 milhão. A bateria reproduzível `scripts/test-pregao-milhao.mjs` foi executada: 950 mil decisões e 50 mil ciclos assíncronos, sem conexão de envio ao portal. O relatório `docs/benchmarks/pregao-um-milhao.json` registra sementes, categorias, hashes e limites. O pedido seguinte é executar uma nova bateria de 14 milhões após concluir esta entrega; ainda não confundir a bateria simulada com homologação de salas reais.

O motor recusa números não finitos, classificação ausente e dados antigos no envio real. O ciclo confirma a sessão imediatamente antes de enviar, reavalia configuração/preço após a confirmação assíncrona e interrompe o item diante de resposta incerta, sem tentar repetir automaticamente. O novo código desktop não equivale a um instalador Windows distribuído: certificado e validação em sala de treinamento continuam necessários.

O panorama nacional passa a trazer 27 UFs, ordenadas por quantidade decrescente com desempate alfabético, inclusive zeros na cobertura coletada. A coleta prioriza publicações recentes e revisita as concluídas no mesmo dia após 15 minutos; após a primeira varredura de oito dias, as revisitas do mesmo dia leem somente o dia corrente. O painel master permite consultar cobertura por modalidade e origem.

Veículos permanecem incluídos em Oportunidades, com uma aba para anúncios e licitações. Imóveis, logística reversa, leilões judiciais e extrajudiciais são mercados separados, ativados no master; preço e venda começam desativados. Contratação avulsa tem validade definida pelo master, pagamento de produção confirmado e revogação por estorno. Nenhum preço, chave ou cobrança real foi criado na implantação. O master também pode conceder acesso manual e cadastrar novos mercados.

A fonte de imóveis verificada é a lista pública da CAIXA por UF. A leitura real de SP retornou 3.488 anúncios na lista gerada em 26/11/2026. A coleta deve preservar essa data separada da consulta. Demais anúncios privados e leiloeiros exigem catálogo JSON público ou autorizado cadastrado pelo master; não há alegação de integração com todos os portais. Os anúncios ficam no Turso; somente permissões, compras, configuração e situação das fontes ficam no Supabase. Cada fonte ativa é agendada diariamente pelo coletor já existente. Fontes de mercados desativados não são coletadas.

Solicitação adicional (ordem atualizada pelo titular: antes da bateria de 14 milhões): leitor PDF compartilhado com busca, seleção, zoom, grifos e anotações persistidas por cliente/documento em celular, computador e tablet. O pedido adicional de marcar/desmarcar todos os filtros foi cancelado pelo titular: os filtros existentes foram preservados.

Pedido adicional do titular na mesma sessão: modelos de tarefas pré-configurados para todos os tipos de certame e anexos por oportunidade, em arquivos individuais ou ZIP, integrados ao cadastro de documentos existente e ao leitor PDF, com isolamento por organização. Essa etapa segue após leitor PDF; ainda não foi implementada nesta entrega de mercados.


## Leitor de documentos e organização por oportunidade — 29/11/2026

Leitor PDF compartilhado nos editais, documentos privados e peças jurídicas: texto selecionável, pesquisa no documento inteiro sem diferenciar acentos, navegação por ocorrência/página, zoom, ajuste à largura, rotação, tela cheia, grifos, marcações de área, notas pessoais e download do original ou da cópia com grifos. PDFs digitalizados sem camada textual permitem marcação de área/notas e OCR local em português (Tesseract no próprio aparelho, em lotes de 8 páginas, também usado pela busca). Do texto reconhecido, o usuário baixa uma **cópia pesquisável** (`<nome>-pesquisavel.pdf`: o mesmo PDF com o texto gravado de forma invisível sob a imagem, na posição de cada linha, em `src/lib/pdfPesquisavel.ts`) ou o **texto em .txt**; o original continua intocado e disponível em “Baixar original”. Grifos e posição de leitura persistem no Supabase por organização, usuário e versão do documento, com RLS. Falhas de gravação mantêm rascunho no aparelho e aviso de sincronização; sair da conta limpa rascunhos locais. Nenhum PDF é enviado a um serviço externo pelo leitor.

Anexos individuais ou ZIP em cada oportunidade, antes e depois da importação para processo; upload múltiplo, 50 MB por arquivo, armazenamento privado existente. O mesmo vínculo permite ver os anexos no processo. Substituição só remove o arquivo anterior depois de confirmar o novo cadastro. ZIPs têm limites de expansão, quantidade e caminhos; PDFs dentro de ZIP recebem identificação da versão do pacote e da entrada. Arquivos ZIP aninhados permanecem disponíveis para download.

Checklists próprios para todas as modalidades cadastradas, incluindo leilões, diálogo competitivo, concurso, manifestação de interesse, pré-qualificação e credenciamento. A importação reconhece as 13 modalidades da fonte. O cliente revisa tarefas/datas antes de criar; há deduplicação e datas passadas ficam desmarcadas. Modelos não competitivos não herdam sessão de lances nem prazo legal de pregão; leilões usam teto máximo de oferta.

Validação: 685 testes Vitest, suíte operacional existente, 14 verificações adicionais de RLS/persistência/anexos, build e lint (avisos já existentes). Leitor exercitado em Chromium e WebKit nas larguras 390 e 1280: busca, seleção, grifos, notas, zoom, rotação e reabertura. WebKit é teste de motor de navegador; não equivale a ensaio em iPhone físico.

A bateria adicional `scripts/test-pregao-14-milhoes.mjs` foi executada na etapa final: **14.000.000 cenários, zero falhas nas verificações**, sendo 13.300.000 decisões e 700.000 ciclos assíncronos em 35 famílias. Relatório: `docs/benchmarks/pregao-14-milhoes.json`, com contagens, sementes e hashes conferidos. O relatório separado não substitui o registro anterior de 1 milhão. Não há envio real, acesso a salas ou promessa de ausência de falhas em produção.


## Ajuste do leitor — rolagem e janela sobre a tela

Todas as páginas ficam disponíveis em rolagem contínua. As folhas próximas da tela são renderizadas sob demanda e liberam o canvas quando saem da região visível, preservando a leitura de documentos longos. Página atual, pesquisa, saltos por página/ocorrência, zoom de 25% a 400%, rotação e anotações continuam funcionando. Grifos e áreas guardam a página de origem da seleção, mesmo quando outra folha está visível.

PDFs dos editais e peças abrem em janela sobre a tela ao acionar “Visualizar documento”; os documentos privados já abrem diretamente nessa janela. O fechamento preserva a tela e a URL do aplicativo. Zoom atua sobre o conteúdo do PDF, pelos controles, Ctrl/Command + rolagem e gesto de dois dedos. Testado em Chromium e WebKit nas larguras 390, 768 e 1280: rolagem até a terceira página, mudança real das dimensões com zoom, busca no documento inteiro, grifo/nota vinculados à terceira página e fechamento sem navegar.


## Revisão das pendências — 06/12/2026

Base: `508ef0b` (Pregão ao Vivo 0.2.14). Lint sem erros, suíte completa (`npm test`) e build aprovados antes e depois das mudanças.

Resolvido nesta revisão:

- **Recomendadas para você** no painel: até 4 sugestões novas do Radar, da empresa selecionada (ou de todas), com aderência, valor, prazo e o motivo do match. Abre a sugestão no Radar. Só aparece com o módulo de agentes liberado ou em teste e quando há sugestões em aberto.
- **Seleção em lote** em Processos (visão Lista): "Selecionar vários", marcar todos os visíveis, mover para etapa ou coluna própria, arquivar e desarquivar. O banco registra a mudança de etapa no histórico pelo mesmo trigger do Kanban; arquivar não reescreve a data de quem já estava arquivado. Regras em `src/lib/processosLote.ts`, com testes.
- Celular: na lista de processos, data, valor e etapa quebram entre itens e não no meio da palavra ("Propost a"); o selo de etapa e o botão "Kanban" não se partem mais. Conferido em Chromium a 390 e 1280 px com dados simulados.
- Texto da tela de Prazos dizia "em breve alertas por e-mail e WhatsApp", mas os lembretes já existem: agora aponta para as notificações e para Configurações.
- Três avisos de hooks do lint corrigidos (Documentos, RastreioAparelho, PedirNotificacoes), sem mudar o comportamento. Restam 28 avisos de fast refresh, que afetam só o recarregamento em desenvolvimento.
- Documentos de pendências atualizados: a agenda em calendário mensal, o checklist, os arquivados, "publicadas hoje", assinaturas, cupons, agentes e push já estavam prontos e constavam como pendentes.

Continua pendente, por depender de algo fora do código ou de uma decisão do titular:

- Certificado de assinatura do instalador Windows (Avast) e validação do Pregão ao Vivo em sala real/treinamento.
- Homologação dos gateways de pagamento com contas reais.
- WhatsApp automático (Z-API em espera).
- Cotador com IA para casar descrições difíceis (depende da chave da plataforma e de definir o custo por plano).
- Colaboradores do master com permissão por área, afiliados/promoções e pró-rata: funcionalidades novas de segurança e cobrança, a especificar.
- Derrotas na análise de empresas: resolvido com o repositório oficial de propostas do Compras.gov (`docs/derrotas-empresas.md`).

## Anotações no master e saúde do sistema — 06/12/2026

- **Anotações da equipe** agora aparecem em Master → Funcionalidades → "Botões · Oportunidades e processos". Vêm liberadas por padrão, para ninguém perder o que já usa. A causa de não aparecerem para os clientes era a migração `20261206160000_edital_ferramentas_anotacoes.sql`, que não foi aplicada em produção.
- **Master → Saúde do sistema** (detalhes em `docs/saude-sistema.md`): confere as migrações e as configurações, recebe os avisos de falha dos clientes e, com a chave de acesso do Supabase, aplica sozinho as atualizações do banco que faltarem.
- **Varredura de telas**: todas as rotas do cliente e do master foram abertas a 390 px e 1280 px. Sete telas que quebravam com resposta vazia foram corrigidas, e a tela "Falta conectar o banco" deixou de estourar a largura no celular.

## Lixeira, e-mail da Sentinela, curva ABC e pedido de notificações — 11/12/2026

- **Lixeira de processos:** excluir guarda o processo e tudo que dependia dele por 30 dias (`processos_lixeira`, migração `20261211120000_lixeira_processos.sql`). Restaurar devolve itens, linha do tempo, prazos, tarefas, documentos e religa contratos, empenhos, salas do Pregão ao Vivo e sugestões do Radar. Exclusão em lote na visão Lista. Teste `scripts/test-lixeira.mjs`.
- **E-mail da Sentinela:** ver [sentinela.md](sentinela.md#e-mail-da-sentinela-09122026).
- **Curva ABC e planilhas de engenharia:** na tela Planilhas (Negócios → Planilhas), liberadas pelo master em Funcionalidades; o Cotador tem um atalho. Ver [cotador.md](cotador.md#curva-abc-11122026).
- **Pedido de notificações:** "Agora não" ficava guardado só na sessão, que o Android apaga ao fechar o app em segundo plano, e a janela voltava toda hora. Agora vale 3 dias, depois 7 e depois 30, guardado no aparelho, e o pedido só aparece ao abrir o app (`src/lib/adiarPush.ts`).
- **Valores em reais:** "1.234,56" deixava o valor do processo vazio; todos os formulários de valor usam `src/lib/numero.ts`.
