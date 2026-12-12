# Cotador (agente)

O Cotador monta a cotação dos itens de um processo. Fica em `/app/agentes/cotador`. Dá para abrir também pelo botão "Cotar com o Cotador" na aba Itens do processo. A IA só entra nas descrições difíceis (veja o fim desta página).

## O que faz

1. **Importar itens do edital:** traz do PNCP o número, o lote, a descrição, a unidade (normalizada, ex.: "UNIDADE (UN)" → "UN"), a quantidade e o valor estimado do órgão. O valor fica vazio quando o orçamento é sigiloso. Itens já cadastrados no processo, pelo número, não são duplicados.
2. **Preço de mercado:** o estudo vai do mais preciso ao mais amplo e para no primeiro com ao menos 3 compras comparáveis:
   1. o **código exato do item** no catálogo (CATMAT/CATSER) que o edital informa no PNCP (`catalogoCodigoItem`), últimos 12 meses;
   2. o mesmo código, últimos 24 meses (o estudo avisa que o período foi ampliado);
   3. a **família do catálogo** (PDM), casada pelas primeiras palavras da descrição (`buscar_catalogo`) ou escolhida à mão.

   Quem troca o catálogo à mão usa só a escolha dele. Com o código exato, a família (PDM) vem das próprias compras e o item ganha o nome do catálogo sem adivinhação.
   - **Mesma unidade e mesma embalagem:** siglas da fonte e nomes do edital são normalizados ("FR-AM" = "Frasco-Ampola", "BOB" = "BOBINA", "CPR" = "Comprimido"...). Quando a unidade do item traz o conteúdo ("BOBINA 5000"), só entram compras com a mesma capacidade.
   - **O que o estudo mostra:** mediana, faixa, intervalo onde está a metade das compras, comparação do valor do órgão com a mediana ("1,5% acima"), base da comparação (mesmo item do edital ou mesma família) com o código CATMAT/CATSER, marcas mais vendidas, fornecedores que mais venderam e as evidências (órgão, município, data, quantidade, marca, fornecedor e link da compra).
   - A fonte responde 404 quando o item não teve compras no período: o Cotador trata como "sem compras", não como erro.
   - Depois consulta o Painel de Preços (`/api/precos`, últimos 12 meses, Brasil inteiro) e guarda em `processo_itens.mercado` a mediana, o mínimo, o máximo, a média e o número de compras, na mesma unidade do item. Quando a unidade é diferente, a tela avisa.
   - Para não estourar o limite de 30 consultas por minuto, faz uma consulta por item do catálogo e espera 2,1 s entre elas.
3. **Sugestão de preço:**
   - O preço-limite é custo ÷ (1 − margem), a mesma conta da aba Itens.
   - O preço proposto sugerido é o valor do órgão; sem ele, a mediana do mercado. Nunca fica abaixo do preço-limite.
   - Cada item recebe uma situação:
     - **Competitivo:** limite abaixo da mediana;
     - **Apertado:** limite entre a mediana e o valor do órgão;
     - **Prejuízo:** limite acima do valor do órgão;
     - **Falta o custo** ou **Sem referência**.
   - "Aplicar preços sugeridos" preenche os itens que ainda não têm preço proposto.
4. **Planilha da proposta:** CSV com ";" e vírgula decimal, que abre direto no Excel em português. Traz cabeçalho (empresa, CNPJ, processo e órgão), item, lote, descrição, unidade, quantidade, marca/modelo, preço unitário, total e total geral. Campos que começam com "=", "+", "-" ou "@" ganham uma aspa na frente, para não virarem fórmula.

## Estudo ponderado e cotação para a empresa (v2, 07/12/2026)

- **Aderência da especificação:** as medidas citadas na descrição são comparadas com as de cada compra (`especificacoes` em `src/lib/estudoPrecos.ts`). Entram gramatura, volume, comprimento, seção, potência, tensão, memória, frequência, BTU, polegadas, folhas, percentual, formato A0–A6, categoria de cabo, processador e DDR.
  - Compra com a mesma grandeza e valor diferente (75 g × 90 g) sai do estudo.
  - Com 3 ou mais compras de descrição parecida (aderência ≥ 50%), só elas entram.
- **Referência ponderada:** mediana ponderada da amostra (`referencia`, `p25` e `p75`). O peso de cada compra vem de:
  - aderência;
  - recência (meia-vida de 18 meses);
  - quantidade parecida com a do edital (até 3× para mais ou para menos pesa inteiro);
  - mesma UF do órgão (+25%).

  A mediana simples continua no estudo.
- **Recortes:** mesma UF do órgão, quantidade parecida e últimos 6 meses. Cada um aparece quando tem 3 compras ou mais.
- **Confiança:** alta, média ou baixa. Conta o tamanho da amostra, a base (item exato ou família), a aderência média, a dispersão e se a consulta veio parcial.
- **Composição do preço do processo** (`processos.cotacao`): impostos sobre a venda, despesas e garantia, frete sobre o custo e margem padrão.
  - Preço mínimo = custo × (1 + frete) ÷ (1 − impostos − despesas − margem).
  - A margem do item vale no lugar da padrão.
  - O formulário de itens do processo usa a mesma conta.
- **Cotação de cada item** (`cotarItem` em `src/lib/cotador.ts`):

  | Valor | Como é calculado |
  |---|---|
  | Proposta inicial | O valor do órgão (teto) ou, sem ele, o 3º quartil do mercado |
  | Preço-alvo | A referência ponderada, limitada ao valor do órgão |
  | Preço mínimo | Custo mais a composição do preço |
  | Lance final sugerido | O alvo, sem descer do mínimo |

  A **chance de vencer** em cada preço é a parte ponderada das compras comparáveis homologadas a um preço igual ou maior. A situação do item segue a chance no preço mínimo:

  | Situação | Regra |
  |---|---|
  | Competitivo | 50% ou mais |
  | Apertado | 20% a 50% |
  | Difícil | Menos de 20% |
  | Acima do teto | Preço mínimo maior que o valor do órgão |
- O resumo do processo mostra os totais no alvo, na proposta inicial e no mínimo, além do lucro estimado no lance sugerido.
- Estudos feitos antes desta versão continuam abertos, com um aviso para gerar o estudo de novo.

## Limite por plano

A chave `cotador` em `limites_ia` limita os **processos cotados por mês**. Cada processo conta uma vez por mês, na primeira importação ou pesquisa de preço (`cotador_usar`, registrado em `ia_uso` com custo zero). Valores iniciais:

| Plano | Processos por mês |
|---|---|
| Teste grátis | 3 |
| Essencial | 20 |
| Profissional | 100 |
| Assessoria | sem limite |
| Cancelado | 0 |

Também é preciso ter o módulo **agentes** liberado. No Kanban, o processo ganha o selo "Cotação em andamento", com quantos itens já têm preço de mercado.

## Curva ABC (11/12/2026)

Fica na tela **Planilhas** (menu Negócios → Planilhas, rota `/app/planilhas`), não mais dentro do Cotador; o estudo de preços de cada processo tem o atalho **Curva ABC**, que abre a tela já no processo (`?processo=<id>`). O painel **Curva ABC dos itens** ordena os itens pelo valor total (quantidade × unitário) e separa a classe A (itens que somam os primeiros 80% do valor), B (os próximos 15%) e C (o restante). A base de valor é escolhida na tela: valor estimado do órgão, sua proposta ou mediana do mercado (começa pela que tem mais itens com valor). **Baixar planilha** gera um CSV para o Excel com o resumo por classe e todos os itens com % do total e % acumulado. Código em `src/lib/curvaAbc.ts`, `src/components/CurvaABC.tsx` e `src/pages/app/Planilhas.tsx`.

A mesma tela traz as **planilhas de engenharia** (orçamento com e sem BDI, cronograma, Excel/PDF). As duas são funcionalidades do master, em **Master → Funcionalidades**: o módulo **Planilhas** (a tela) e o recurso **Planilhas de engenharia** (Oculto, Em breve, Plano/cliente ou Liberado). A migração `20261211122000_planilhas_funcionalidade.sql` cria as duas em Plano/cliente só com o Ambiente interno, que era o piloto; o id fixo no código saiu. Ocultar a tela esconde também as planilhas de engenharia.

## Cotador com IA para descrições difíceis (12/12/2026)

Quando o edital não informa o código do item e a busca por palavras não acha a família no catálogo, a IA entra
(`server/cotadorIA.js`, `POST /api/agentes?agente=cotador-ia`, modelo leve dos agentes):

1. lê a descrição e propõe até 4 termos do jeito que o catálogo nomeia ("soro fisiológico 0,9% bolsa" → "CLORETO DE SÓDIO");
2. o servidor pesquisa esses termos no catálogo (`buscar_catalogo`, com o login do cliente) e junta até 25 candidatos;
3. a IA escolhe o candidato que é o mesmo produto ou serviço, com confiança e motivo. Só vale código da lista;
   abaixo de 60% de confiança, nenhum é escolhido.

Onde aparece:

- **Pesquisar preços**: depois da busca normal, os itens sem catálogo vão para a IA em lotes de 10. O item escolhido é
  gravado no processo e o estudo de preços segue normalmente, com o aviso "Item do catálogo escolhido pela IA (…)".
- **Escolher item do catálogo** (por item): botão **Sugerir com IA**, que mostra a sugestão no topo para confirmar.

Limite por plano: chave `cotador-ia` em `limites_ia`, em **itens por mês** (Master → Planos, ou exceção por cliente).
Cada item enviado à IA conta um uso (`ia_uso`); se a IA falhar, o uso é devolvido. Com a IA do próprio cliente
("Minha IA" nos agentes), não conta. Valores iniciais (migração `20261212170000_cotador_ia.sql`):

| Plano | Itens por mês |
|---|---|
| Teste grátis | 10 |
| Essencial | 50 |
| Profissional | 200 |
| Assessoria | 500 |
| Cancelado | 0 |

Para achar de quem comprar os itens, veja [Fornecedores com IA](fornecedores-ia.md).
