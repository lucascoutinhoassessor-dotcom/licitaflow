# Marcas da Análise de mercado (17/12/2026)

O cartão **Marcas** do panorama ("Indicadores do recorte") ficava sempre em "Contagem não verificada neste recorte".
O motivo: a API de resultados que alimenta o panorama (`3_consultarResultadoItensContratacoes_PNCP_14133`, ver
`carga-diaria.md`) não tem nenhum campo de marca.

## De onde vem a marca

Do **Painel de Preços** (`modulo-pesquisa-preco/1_consultarMaterial`), o mesmo que a busca por produto já usa. Cada
registro traz `marca`, `dataResultado`, `estado`, `precoUnitario`, `quantidade` e `idCompraItem`. O Painel só aceita
consulta por código de item ou de PDM, nunca por período. Por isso a carga percorre a lista de PDMs de material do
catálogo (`modulo-material/3_consultarPdmMaterial`, ~20,5 mil), um por consulta. Serviço não tem marca.

**Cobertura:** só as compras feitas pelo Compras.gov.br (federais e os estados e municípios que usam o portal), e só
os itens em que o fornecedor informou a marca. A tela diz isso na lista de marcas.

## Como roda

- `.github/workflows/atualizar-marcas.yml`, duas vezes por dia (01:07 e 13:07 em Brasília), até 300 min por rodada.
  Também pode ser disparada à mão em GitHub → Actions → "Atualizar marcas da Análise de mercado" → Run workflow.
- `python3 scripts/mercado_marcas.py rodar`:
  1. renova a lista de PDMs uma vez por mês;
  2. consulta, 3 por vez, primeiro os PDMs nunca consultados, depois os vencidos: com compras a cada 7 dias, sem
     compras a cada 45. A janela de datas da compra começa 6 meses antes do primeiro mês publicado no panorama;
  3. guarda o resumo de cada PDM (dia do resultado × UF × marca: valor e resultados) em `dados-mercado-marcas/`, fora
     do git. A rotina guarda essa pasta no cache do Actions e a recupera na rodada seguinte;
  4. publica `server/dados-mercado-historico/marcas/AAAA-MM.json.gz` **só quando todos os PDMs já foram consultados**
     (com ciclo incompleto, a contagem sairia baixa). Cadência, para o repositório não inchar: mês sem arquivo na hora;
     os 2 meses mais recentes a cada 7 dias; todos a cada 30 dias;
  5. sempre grava `server/dados-mercado-historico/marcas/estado.json` com o andamento (PDMs consultados / total).
     Enquanto a primeira passada não termina, o cartão mostra a porcentagem.
- Medido em 17/12/2026: ~55 PDMs por minuto, então a primeira passada leva ~7 h (duas rodadas). Já houve
  `429 Too Many Requests`: a carga espera 30 s, 60 s… e tenta de novo; um PDM que falhar fica para a próxima rodada.

## Quando o panorama ganha meses

Cada consulta guarda o início da janela de datas que usou. Se o panorama ganhar meses mais antigos, a janela cresce
para trás e todos os PDMs voltam para a fila (18/12/2026: a 1ª rodada consultou só 2026, antes de 2024 e 2025 entrarem
na main). Sem isso, a passada fecharia com 2024 e 2025 cobertos só em parte dos produtos. Janela que encolhe (o mês
mais antigo sai todo mês) não reconsulta nada.

## Se o cache do Actions sumir

O cache expira depois de 7 dias sem uso. Se sumir, a carga recomeça a primeira passada do zero. Os arquivos por mês
já publicados ficam como estão até a nova passada terminar, porque nada é publicado com ciclo incompleto. Para
remontar os meses na hora, depois de uma passada completa: `python3 scripts/mercado_marcas.py publicar --forcar`.

## No servidor e na tela

- `server/mercado-historico.js` lê os arquivos (`lerMarcasMes`) e devolve, em `acao=historico`, `indicadores.marcas`
  (marcas distintas no recorte de dias e UF) e `marcas` (`total`, `itens`, as 100 de maior valor, `mesesSemMarcas`,
  andamento da carga). Mês sem arquivo não vira zero.
- O cartão mostra a contagem. Sem arquivos, mostra o andamento do levantamento ou indica a busca por produto.
  "Ver marcas" abre a lista por valor, com o aviso de cobertura.
- Testes: `scripts/test_mercado_marcas.py` (sem rede), `server/mercado-historico.test.ts` e
  `src/pages/app/AnaliseMercado.panorama.test.tsx`.
