# Ranking de cada item (1º, 2º, 3º colocados…)

Ao abrir uma compra ou oportunidade já encerrada do Compras.gov.br, a lista de concorrentes de cada item mostra **todas
as propostas com a classificação oficial**, sem esperar, sem app aberto e sem captcha.

## De onde vem

Do repositório oficial de propostas do Compras.gov
(`https://repositorio.dados.gov.br/seges/comprasgov/propostas/{ano}/{mes}/propostas-{ano}-{mes}.csv.zip`), o mesmo usado
pelas vitórias e derrotas (docs/derrotas-empresas.md). Ele traz uma linha por proposta de cada item **homologado** desde
01/2022 e é atualizado aos domingos às 8h.

| Campo na tela | Coluna oficial |
|---|---|
| Colocação | `classificacao` (1 = vencedora). Sem classificação não há posição, e a tela não inventa uma. |
| Valor | `valor_negociado_julgamento_calculado`, senão `valor_lance_calculado`, senão `valor_proposta_calculado` |
| Valor inicial | `valor_proposta_calculado` |
| Situação | com classificação: classificada; sem classificação e `situacao_proposta = 2`: desclassificada; o resto: participou |
| ME/EPP, UF | `porte_empresa_participante` (1 ou 2), `uf` |

**O que essa base não tem:** marca, modelo, motivo da desclassificação e histórico de lances. Esses dados continuam vindo
do app Pregão ao Vivo ou da extensão, que leem a página da compra quando o cliente a abre e completam a mesma linha.
Pessoa física (CPF) não é guardada.

## Como a carga funciona

1. No domingo, o workflow `.github/workflows/atualizar-derrotas.yml` baixa cada mês uma vez. `scripts/derrotas_propostas.py
   montar ... --ranking ranking.db` monta as derrotas e, no mesmo arquivo, o ranking (`scripts/ranking_itens.py`): uma
   linha por compra, com os itens em JSON compactado e um hash do conteúdo.
2. `derrotas_propostas.py enviar-ranking ranking.db` manda listas de até 2.000 `[compra, hash]` para
   `POST /api/resultados?perfil=ranking-carga`. O servidor responde quais mudaram, e só essas são enviadas, em lotes
   de até ~2,8 MB. A primeira carga manda tudo; nas semanas seguintes vão só as compras novas ou alteradas.
3. A autenticação é a mesma das derrotas: um token OIDC do GitHub Actions, sem senha guardada.
4. O servidor (`server/ranking-itens.js`) valida cada compra e grava na tabela `propostas_compra` do **Turso**
   (`id_compra`, `hash`, `dados` em `gz:base64`, `atualizado_em`).

## Consulta

`/api/atas?acao=enviadas&idCompra=...` (a mesma consulta que a tela de concorrentes já faz) acrescenta o ranking como uma
"ata" com `fonte: 'dados-abertos'`. Se o Turso estiver fora do ar ou na cota, a consulta segue sem o ranking.
Na tela, `dados-abertos` usa a numeração do portal, como as propostas capturadas pelo app (`doComprasGov` em `src/lib/atas.ts`).
Quando as duas fontes existem, as linhas se juntam pelo CNPJ e a marca do portal completa o ranking oficial.

## Tamanho e custo

Medido com mai–jul/2026 (2,3 milhões de propostas): ~14 bytes compactados por proposta. A base inteira desde 2022 tem por
volta de 50 milhões de propostas: **~700 MB compactados, ~950 MB no Turso** (base64), dentro dos 9 GB do plano Developer.
São cerca de 1,5 milhão de linhas escritas na primeira carga e algumas dezenas de milhares por semana depois. Cada
consulta lê uma linha.

## Limitações conhecidas

- Os meses mais recentes ficam incompletos até a homologação: o item só entra no arquivo depois de homologado.
- Em jun/2026, 66% dos itens tinham o 1º colocado no arquivo, e em uma amostra de 27 itens, 25 bateram com o vencedor do
  PNCP. Faltam colocações em alguns itens, e a tela avisa quando a lista não está completa.
- Compras de outros portais (BLL, BNC, prefeituras) não estão nessa base.
