# Fornecedores com IA (agente)

Encontra fornecedores com aderência aos itens de uma oportunidade e explica por que cada um serve. Fica em `/app/agentes/fornecedores`. Também abre:

- pelo botão "Encontrar fornecedores" do Cotador (`?processo=`);
- pelo mesmo botão na página da oportunidade (`?controle=`).

## De onde vêm os itens

| Origem | Código usado |
|---|---|
| Processo | Na ordem: o código exato do edital no PNCP (`catalogoCodigoItem`), o código exato usado no estudo do Cotador e a família do catálogo (PDM) escolhida no Cotador. |
| Oportunidade | O código exato do edital no PNCP. |
| Descrever o que procuro | Item escolhido no catálogo: a família (PDM) do material ou o código do serviço. |

Cada busca usa até 15 itens. Itens sem código do catálogo ficam de fora, e a tela avisa quais.

## Como a busca funciona (`server/fornecedoresIA.js`, `POST /api/agentes?agente=fornecedores`)

1. **Quem já vendeu cada item ao governo:** Painel de Preços do Compras.gov.br, últimos 24 meses. Até 12 itens são consultados, com uma página de até 500 compras por item e 30 minutos de cache.
2. **Nota calculada (0 a 100):**

   | Critério | Peso |
   |---|---|
   | Itens que atende | 40 |
   | Frequência de vendas | 15 |
   | Recência | 15 |
   | Já vendeu na UF de entrega | 15 |
   | Preço praticado em relação à mediana do item | 15 |

   A sede na UF de entrega soma 10 pontos para quem nunca vendeu lá. Empresas bloqueadas (`server/bloqueio.js`) nunca aparecem.
3. **Dados públicos do CNPJ:** Receita Federal, pela BrasilAPI, para os 12 primeiros. Traz situação cadastral, porte, sede, atividade (CNAE), telefone e e-mail. Quem não está ATIVA sai da lista. O papel provável vem do CNAE:

   | Divisão do CNAE | Papel |
   |---|---|
   | 10 a 33 (indústria) | Fabricante |
   | 46 (atacado) | Distribuidor |
   | 45 e 47 (varejo) | Revenda |
   | Demais | Prestador |
4. **IA (Claude Haiku, `MODELOS['fornecedores-ia']`):**
   - reavalia até 15 empresas e explica motivos e cuidados (por exemplo, "também vende ao governo e pode ser concorrente");
   - sugere marcas, dá dicas de negociação e escreve o pedido de cotação.

   A aderência final é a média da nota calculada com a nota da IA. Sem IA no servidor, ou se ela falhar, o ranking usa só a nota calculada e a tela avisa.
5. **Busca guardada:** fica em `ia_fornecedores_buscas`. A equipe lê e apaga as buscas; só o servidor grava.

Na tela, cada fornecedor tem:
- telefone e WhatsApp (só celular), já com a mensagem;
- e-mail, já com a mensagem;
- link para a Análise da empresa.

## Limite por plano (não é livre)

A chave `fornecedores-ia` em `limites_ia` limita as **buscas por mês**:
- todo plano tem um número;
- o limite vale também com a IA própria do cliente, porque as consultas são do LicitaForce;
- além do limite mensal, cada usuário pode fazer no máximo 3 buscas a cada 5 minutos.

O uso é reservado em `ia_uso` antes da consulta. Se as fontes falharem, a reserva é devolvida e a busca não conta.

| Plano | Buscas por mês |
|---|---|
| Teste grátis | 2 |
| Essencial | 10 |
| Profissional | 30 |
| Assessoria | 80 |
| Cancelado | 0 |

O master ajusta esses valores em Planos e abre exceções na ficha do cliente, como nos demais agentes.

## No master: como colocar o agente para funcionar

O painel **Master → IA dos agentes → "Fornecedores com IA: passo a passo"** mostra o estado real de cada etapa e o link para resolvê-la:

1. **Liberar para os clientes** (Master → Funcionalidades). O módulo "Agentes de IA" e o botão "Fornecedores com IA" (grupo "Botões · Agentes de IA") precisam estar liberados. O botão vem liberado por padrão. "Plano/cliente" libera só para os escolhidos; "Em breve" mostra o agente sem abrir; "Oculto" esconde o cartão, a página e os botões "Encontrar fornecedores" do Cotador e da oportunidade. O servidor também recusa a busca quando o agente não está liberado.
2. **Banco de dados atualizado** (Master → Saúde do sistema). A migração `20261207100000_cotacao_fornecedores_ia.sql` cria a tabela das buscas e coloca o limite nos planos. Sem ela, o agente responde com erro.
3. **IA dos agentes** (opcional). Usa a mesma conexão do Leitor e do Jurídico. Sem IA, a busca funciona só com a nota calculada.
4. **Buscas por mês em cada plano** (Master → Planos). Exceções para um cliente ficam na ficha dele, em "Agentes de IA".
5. **Uso neste mês** (Master → Consumo de IA).

## Busca feita pelo master (Master → Fornecedores com IA)

A mesma busca dos clientes, feita pelo administrador da plataforma (`POST /api/agentes?agente=fornecedores&master=1`):

- **Para quem:** "Só para mim" (o resultado aparece na tela e não fica guardado) ou um cliente. Com um cliente, a busca fica na conta dele (`ia_fornecedores_buscas`, `created_by` = master), e a equipe dele vê em "Buscas anteriores".
- **De onde vêm os itens:** de um processo do cliente (lido pelo servidor com a chave de serviço: `acao=processos` e `acao=itens`), de uma oportunidade do PNCP ou do catálogo.
- **Limite:** não confere nem gasta o limite do plano do cliente. Com cliente escolhido, o custo é registrado em `ia_uso` como `fornecedores-ia-master` e aparece em Consumo de IA como "Fornecedores com IA (master)". Por usuário, o limite é de até 6 buscas a cada 5 minutos.
- **IA:** usa a conexão de IA dos agentes, como o cliente.
- **Acesso:** o servidor confere `is_platform_admin` antes de qualquer leitura ou busca.

## Expansão de 18/12/2026: fornecedores nacionais e internacionais

- **Modos:** inteligente, nacionais, internacionais, fabricantes, distribuidores, com/sem histórico em licitações, importação, por produto, especificação, marca/modelo, oportunidade e CNPJ/razão social, além de texto livre ("500 ventiladores de teto 220 V, fabricante nacional"). Sem itens do catálogo e sem modo, continua o comportamento antigo (`com_historico`).
- **Fontes integradas de verdade:** histórico do governo (PNCP/Compras.gov, como antes), Receita Federal pela BrasilAPI (situação do CNPJ), câmbio PTAX do Banco Central e a pesquisa na internet da IA dos agentes (Gemini + Google Search ou Claude + web search). **Fontes só por link** (não há API pública/gratuita ou bloqueiam robôs): Mercado Livre, Google, Alibaba, Made-in-China, Global Sources, DHgate, IndiaMART, 1688, AliExpress, Europages. A tela diz quais fontes foram consultadas, quais falharam e o porquê.
- **Pesquisa na internet tem custo por consulta no provedor:** fica atrás do recurso `recurso-fornecedores-web` (liberação explícita no master). Sem ele, a busca usa governo + Receita + links.
- **Confiabilidade:** cada dado do fornecedor externo é `verificado` (Receita/link conferido), `declarado` (da página do fornecedor) ou `estimado`; o que não veio aparece como "Não informado". Links são conferidos (HEAD/GET) e marcados como ok, protegido ou falhou.
- **Classificação transparente:** 8 critérios com peso exibido; o histórico em licitações é só bônus e não pune quem não tem.
- **Estimativa de importação** (`src/lib/importacao.ts`): PTAX, frete, seguro, II, IPI, PIS/COFINS-importação (2026) ou CBS/IBS (2027), AFRMM, ICMS por dentro, Siscomex e despesas, com premissas editáveis e o aviso de que não é cálculo definitivo.
- **Carteira e vínculos:** `fornecedores_carteira` (favoritos e carteira por organização, chave cnpj/site/nome) e `fornecedores_vinculos` (fornecedor ligado a um processo ou item; aparece no resumo do processo).
- **Cache:** mesma busca da mesma organização em 24 h devolve o resultado guardado, sem gastar limite ("Buscar de novo" força).
- **Recursos no master:** `recurso-fornecedores-web` (explícito), `-internacional`, `-importacao`, `-exportar`; o servidor confere internacional e web, não só a tela.

## Radar e Processos (mesma entrega)

- Radar: visões Novas, Recomendadas, Todas, No funil, Arquivadas e Lixeira (`radar_pagina`, `radar_contagens`), seleção por item, página ou todas da visão (`radar_ids_da_visao`), ações em massa (`radar_adicionar_lote`, `radar_acao`) com relatório de falhas. Arquivadas/excluídas nunca voltam nas buscas.
- Modos de adição ao funil no perfil: manual (padrão), semiautomático (marca "Recomendada") e automático (cria processos sozinho, só com autorização registrada no perfil e o recurso `recurso-radar-automatico` liberado no master; limite por dia e etapa/coluna inicial).
- Processos: seleção também no Kanban (cartão, coluna, todos filtrados; arrastar fica desligado enquanto seleciona), ações em massa por `processos_lote` (o banco confere a permissão de cada um e grava `acoes_auditoria`), restauração em massa na lixeira (`processos_restaurar_lote`).
- Testes do banco: `node scripts/test-radar-funil.mjs`.
