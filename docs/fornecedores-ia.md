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
