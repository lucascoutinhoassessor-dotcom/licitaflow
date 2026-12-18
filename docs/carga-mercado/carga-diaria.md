# Carga diária da Análise de mercado (11/12/2026)

A visão geral da Análise de mercado (mapa por estado, valor por mês, compras, órgãos, empresas, catálogo, esfera,
poder e modalidade) passou a ser atualizada **todo dia**, sem ninguém precisar rodar nada.

## De onde vêm os dados

- **Resultados homologados:** API de dados abertos do Compras.gov, `modulo-contratacoes/3_consultarResultadoItensContratacoes_PNCP_14133`,
  um dia por vez (cerca de 8 mil resultados num dia útil, uns 35 s para baixar).
  É a fonte mais completa: num mesmo dia, o arquivo mensal da SEGES (usado antes) tinha 7 resultados do Acre, e a API tem 83.
- **Esfera e poder:** cadastro do órgão no PNCP (`/api/pncp/v1/orgaos/{cnpj}`), guardado em `dados-mercado/orgaos.json`
  para não consultar o mesmo órgão de novo.
- **Modalidade:** posições 7–8 do `idCompra` do Compras.gov (03 Concorrência, 05 Pregão, 06 Dispensa, 07 Inexigibilidade).
  Quando o código não diz (credenciamentos e compras de outros sistemas, cerca de 8% do valor), a modalidade vem da consulta
  da compra no PNCP (`/api/consulta/v1/orgaos/{cnpj}/compras/{ano}/{seq}`), guardada em `dados-mercado/modalidades.json`.
- **Catálogo:** arquivos mensais de itens da SEGES (`compra_item_AAAA_MM.csv.zip`), cruzados pelo `idCompraItem`. Os itens
  de uma compra entram no mês em que ela foi publicada, então a carga lê os últimos meses. Parte dos resultados fica sem
  código (`resultadosComCatalogo` menor que o total), e a tela já trata isso.

## Regras

As mesmas do conciliador dos arquivos da SEGES (`scripts/reconcile_csv.py`): vale a versão mais recente de cada resultado;
conta só resultado ativo, sem cancelamento, sem subcontratação e sem moeda estrangeira; em registro de preços, só o
primeiro classificado; o dia é a data do resultado e a UF é a da unidade compradora.

## Como roda

- `.github/workflows/atualizar-mercado.yml`, todo dia às 06:23 (Brasília), na main. Também pode ser disparado à mão em
  GitHub → Actions → "Atualizar Análise de mercado" → Run workflow.
- `python3 scripts/mercado_api.py diario`:
  1. baixa os dias que faltam na janela (mês atual e os três anteriores);
  2. relê os últimos 10 dias e os de 14 e 21 dias atrás: os resultados de um dia aparecem na API ao longo da semana
     seguinte (em 11/12/2026, de 05/12 em diante ainda vinha zero);
  3. guarda um resumo por dia em `dados-mercado/dias/AAAA-MM-DD.json.gz` (cerca de 60 KB por dia útil; 400 dias guardados);
  4. monta um arquivo por mês em `server/dados-mercado-historico/AAAA-MM.json.gz`. Só o mês atual e o anterior são
     refeitos todo dia; os meses fechados ficam como foram publicados (o repositório não cresce a cada carga).
- Depois confere os arquivos com os testes das telas e, se algo mudou, faz um commit na main. A Vercel publica.

## Histórico de três anos (desde 17/12/2026)

- O histórico vai de jan/2024 (início da Lei 14.133 obrigatória) até hoje, até três anos para trás.
- Fica no servidor: `/api/mercado?acao=historico&de=&ate=&uf=` (`server/mercado-historico.js`) soma o período e devolve
  só o resumo (mapa, meses, indicadores). O navegador não baixa mais o arquivo inteiro.
- Compras, órgãos, empresas e itens do catálogo entram como hash de 32 bits de cada identificador, para contar distintos
  em qualquer período sem dicionário compartilhado (colisões estimadas em ~0,02% com 1,5 milhão de valores).
- Carga retroativa de um período: `coletar --de --ate`, depois `publicar --meses AAAA-MM,...` (baixa os arquivos de
  itens da SEGES para o catálogo). Os resumos diários com mais de 400 dias não vão para o repositório: o mês publicado
  já guarda tudo que a tela usa.

## Proteções

- Um dia só é gravado quando todas as páginas vieram (total igual ao informado pela API).
- Se a nova leitura de um dia vier com mais de 30% menos resultados que a anterior, a anterior fica.
- Dia com erro não derruba os outros; fica para a próxima rodada.
- Os últimos dias que ainda vêm vazios da API não são publicados como "zero": a tela mostra "Dados até" o último dia com
  resultados.
- Se os testes das telas falharem, nada é publicado e o site continua com a versão anterior.
- Os dezembros de 2024 e 2025 (carga anterior, arquivos da SEGES) continuam publicados como estavam, com identificadores
  próprios; os da carga diária começam depois deles, para não colidir na contagem de distintos.

## Acompanhar

Master → Saúde do sistema → **Rotinas automáticas e bases de dados** → "Análise de mercado": mostra até que dia os
dados vão. Fica amarelo com mais de 3 dias sem dados novos. Falhas da rotina aparecem em GitHub → Actions.

## Carga inicial e reprocessamento

```
python3 scripts/mercado_api.py coletar --de 2026-09-01 --ate 2026-12-10      # dias que faltam
python3 scripts/mercado_api.py coletar --de 2026-11-01 --ate 2026-11-30 --refazer
python3 scripts/mercado_api.py publicar
```

Testes: `python3 scripts/test_mercado_api.py` (também em `npm test`).

## Valores fora da curva

Uma compra cujo valor homologado passa de R$ 1 bilhão (`VALOR_SUSPEITO` em `scripts/mercado_api.py`) fica fora das
somas de valor: quase sempre é erro de digitação no portal (por exemplo, uma dispensa municipal de R$ 108 bi em
01/04/2026). A compra continua contada em compras, órgãos e empresas, e a tela informa quantas ficaram de fora e quanto
somavam. Em 2026 foram 32 compras, que juntas somavam R$ 263,9 bi.

## Vitórias por empresa (Análise de empresas)

Desde a versão 2 dos resumos diários, cada dia guarda também as empresas vencedoras (`fornecedores`: nome, porte e, por
compra, itens e valor). `publicar_empresas` monta um índice por mês em `server/dados-empresas-mercado/AAAA-MM/x.json.gz`,
com 16 partes pelo primeiro caractere hex do sha256 do CNPJ. Cada compra vencida vira
`[dia, órgão, UF, modalidade, itens, valor, controle]`, e o valor fica `null` quando a compra passa de R$ 1 bilhão.

A ficha da empresa (`/api/resultados?perfil=historico-vitorias-v1`) lê uma parte por mês do período e respeita as
modalidades liberadas da organização. Os totais, órgãos, estados e a sazonalidade da ficha passam a usar essa base quando
ela cobre o período e a consulta ao vivo vem cortada (limite de 12.000 resultados) ou acha menos.

Um mês só é publicado quando todos os seus dias já estão na versão 2. Para montar à mão:
`python3 scripts/mercado_api.py empresas --meses 2025-01,2025-02`.

## Paginação da API (versão 3 dos resumos)

A paginação de `3_consultarResultadoItensContratacoes_PNCP_14133` não é estável: num dia com 5.844 resultados, as 12
páginas traziam 637 repetidos e deixavam outros tantos de fora, o que subestimava os totais em cerca de 10%. Desde a
versão 3, cada dia é consultado só com resultados ativos (`situacaoCompraItemResultadoId=1`) e dividido em faixas de
`valorTotalHomologado` até cada faixa caber em uma página. Faixas com centenas de resultados do mesmo valor são
separadas pelo porte do fornecedor. Os três anos foram recoletados assim em 18/12/2026.
