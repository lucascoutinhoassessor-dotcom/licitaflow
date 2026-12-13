# Vitórias e derrotas na Análise de empresas

A ficha de cada empresa (Análise de empresas → CNPJ) mostra o card **Vitórias e derrotas**, com:

- itens disputados, vitórias, derrotas e taxa de vitória no período escolhido;
- quanto ela ganhou e quanto ficou com os vencedores nos itens que ela perdeu;
- um gráfico mês a mês;
- quem mais venceu essa empresa nos últimos 24 meses (com link para a ficha do concorrente);
- as 15 derrotas mais recentes: item, proposta dela, colocação, vencedor, preço vencedor, diferença em % e link do PNCP.

O card aparece para quem tem a consulta de participações liberada (o mesmo controle do "Histórico de participações federais").

## De onde vêm os dados

A fonte é o repositório oficial de propostas do Compras.gov:
`https://repositorio.dados.gov.br/seges/comprasgov/propostas/{ano}/{mes}/propostas-{ano}-{mes}.csv.zip`.
Ele traz **todas as propostas de todos os participantes** dos itens homologados no Compras.gov desde 01/2022,
e é atualizado aos domingos às 8h. Regras usadas (as mesmas do LEIAME do repositório):

- `classificacao = 1` é a proposta vencedora; outras colocações são derrota;
- proposta sem classificação num item que teve vencedor também é derrota ("sem classificação": desclassificada, inabilitada ou recusada);
- item sem vencedor no arquivo fica de fora;
- valor final = `valor_negociado_julgamento_calculado`, senão `valor_lance_calculado`, senão `valor_proposta_calculado` (valores unitários);
  os totais multiplicam pela quantidade, e itens acima de R$ 2 bilhões (erro de digitação) ficam fora das somas;
- o mês de cada item é o da homologação;
- propostas de pessoa física (CPF) não são guardadas; quando uma pessoa física vence, aparece só "Pessoa física".

Prefeituras e estados que usam outras plataformas não aparecem nessa base.

## Como a carga funciona

1. **Domingo, 15:17 (Brasília)**, o GitHub Actions roda `.github/workflows/atualizar-derrotas.yml`.
2. `scripts/derrotas_propostas.py montar` baixa os meses desde 2022-01 (um de cada vez, apagando cada arquivo depois de ler),
   monta o resumo por empresa e grava 256 partes `xx.json.gz` (xx = 2 primeiros hex do sha256 do CNPJ) e um `manifesto.json`.
   Se faltar um mês no meio ou vierem poucas empresas, para sem publicar nada.
3. `scripts/derrotas_propostas.py enviar` manda cada parte para `POST /api/resultados?perfil=derrotas-carga`.
   **Não há senha no GitHub**: o workflow pede ao GitHub um token OIDC (permissão `id-token: write`), e o servidor
   (`server/derrotas-empresa.js`) confere a assinatura do GitHub, o repositório, a branch `main`, o arquivo do workflow e o evento
   (agendado ou manual).
4. O servidor confere o formato de cada parte e grava no **Storage do Supabase**, bucket privado `derrotas`
   (fora do banco Postgres; migração `20261212160000_derrotas_storage.sql`), em `v/<versão>/xx.json.gz`.
5. No fim, com as 256 partes presentes, grava `atual.json` apontando para a versão nova e apaga as versões antigas,
   mantendo só a anterior (para voltar atrás).

A leitura (`GET /api/resultados?perfil=derrotas-v1`) lê `atual.json` (cache de 10 minutos) e só a parte do CNPJ consultado
(cache de 30 minutos). Volume: cerca de 120 mil empresas e algumas dezenas de MB no total.

## Rodar à mão

- GitHub → Actions → "Atualizar vitórias e derrotas" → Run workflow (leva cerca de 30 minutos).
- Teste local sem rede: `python3 scripts/test_derrotas_propostas.py`.
- Montar localmente: `python3 scripts/derrotas_propostas.py montar /tmp/derrotas --de 2025-01 --ate 2025-03 --minimo-empresas 1`.

## Voltar atrás

Editar `atual.json` no bucket `derrotas` para a versão de `anterior` (Supabase → Storage). Para desligar a tela,
basta reverter o card em `src/pages/app/AnaliseEmpresaDetalhe.tsx`; o bucket pode ser esvaziado sem afetar o resto do app.
