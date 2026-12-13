# Reconciliação da produção com o GitHub (10–11/12/2026)

Referência: deploy por CLI `pk30r11en` (`dpl_5EWACxn6qQM5SZfpYC9bWoREfT75`), código entregue pelo dot como
`dot/producao-2026-12-10` (commit `1b85174`, pai `e0979d4`). A referência não foi enviada ao GitHub: as mudanças
foram aplicadas sobre a `main` (`6e4b32a`) num commit só.

## Já estava dos dois lados (main e produção)
Tudo o que existia até `e0979d4` (08/12): oportunidades, processos, radar, sentinela, pregão ao vivo, master,
mentoria, checkout, cotador, jurídico, leitor (tela principal) etc.

## Recuperado da produção (estava no ar, faltava no GitHub)
- Análise de Mercado: mapa nacional e panorama que abrem sem pesquisa, recortes de homologadas
  (`src/data/mercado-*.json`, `server/mercado.js`, `api/mercado-artefatos.py`).
- Histórico de participações por empresa (`server/dados-empresas-historico/`, `HistoricoParticipacoesEmpresa`).
- Contratações futuras / PCA (`ContratacoesFuturas`, `server/dados-pca/`, `server/pca-*`).
- Planilhas de engenharia com Curva ABC e BDI, restritas ao piloto do Ambiente interno
  (`PlanilhasEngenharia`, `orcamentoEngenhariaExport`, `pilotoPlanilhasEngenharia`). Em 11/12/2026 saíram do
  Cotador para a tela Planilhas e passaram a ser liberadas pelo master (ver [cotador.md](cotador.md#curva-abc-11122026)).
- Relatório de disputas por CNPJ e vínculos (`VinculosRelatorioDisputas`, `Relatorios`).
- Conferência de certidões, identidade de documentos, início do Leitor, preferências dos assistentes.
- Gemini do LicitaForce por cliente, coleta manual de editais (migrações já aplicadas no banco).
- Concorrentes: termo de julgamento e decisões do Compras.gov, link "Ver propostas no Compras.gov.br".
- SEO das páginas públicas (robots, sitemap, guia, cabeçalhos noindex).

## Mantido da main (não estava publicado)
- Concorrentes pelo app Pregão ao Vivo 0.2.18: o site pede as propostas ao abrir a compra
  (`PedidoConcorrentesApp`, `propostas_pedidos`). Na versão do dot a sincronização pela extensão saiu;
  o pedido ao app virou uma linha de status acima dos itens.
- Histórico de oportunidades com 3 anos (`server/turso.js`), junto com o modo avulso da produção.
- Vitrine pública da oportunidade compartilhada (`/oportunidade/:cnpj/:ano/:seq`).

## Mantido como na main, de propósito
- `.gitignore`, `.env.example`, `.github/workflows/*`, `.claude/launch.json`, `desktop/.gitignore`: não vão no
  upload da CLI, por isso apareciam como apagados na referência.

## Migração reescrita pelo dot
`supabase/migrations/20261206120000_mensagens_ia_engajamento.sql` foi reescrita na referência. O banco de
produção tem a versão do dot (coluna `engajamento_somente_previa`, padrão 0, rotina em `7 * * * *`), então o
repositório passa a ter essa versão, que é a aplicada.

## Testes ajustados
- `scripts/test-ia-chave.mjs`: com o Gemini liberado por cliente (migração 20261210112000), o teste libera a
  organização antes de escolher a IA da plataforma e confere a recusa sem liberação. Falhava também no código
  publicado.
- Dois testes de tela simulam a nova linha `PedidoConcorrentesApp`.

## Pontos para decisão
- `src/lib/pilotoPlanilhasEngenharia.ts` traz fixo o id da organização interna do piloto. Não é segredo
  (o acesso depende da sessão e da RLS), mas fica público no repositório.
- Os dados públicos compactados (PNCP/PCA, ~13 MB) entram no repositório porque as funções da Vercel os
  incluem no build.
- `api/` passa a ter 13 funções (a produção já publica assim).
