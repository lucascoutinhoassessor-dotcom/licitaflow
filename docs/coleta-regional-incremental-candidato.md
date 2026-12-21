# Candidato: reparo incremental por UF na coleta de editais

## Escopo e limite

O lote nacional de atualizações do PNCP pode ficar atrás do índice filtrado. No
caso auditado de Rondônia, o controle apareceu na consulta por CNPJ, enquanto a
página 53 nacional ainda terminava na revisão das 12h57. A publicação oficial
era às 13h03, e a contingência só o indexou às 14h07. Não foi erro demonstrado do
cursor nacional. Depois da recuperação, a sonda oficial RO/8 confirmou o filtro:
publicações com 10 registros e atualizações com 23, ambas em uma página; o
controle estava em ambas. A sonda tardia não prova que o filtro UF tinha o edital
no instante original. A solução reduz dependência do índice nacional, não
garante velocidade ou cobertura do fornecedor.

O piloto reutiliza a rota oficial **publicação** por dia Brasília, UF e
modalidade, dentro do lease, orçamento, espaçamento e backoff já usados pela
rodada. Substitui no máximo um slot que efetivamente faria publicação nacional,
a cada quatro minutos elegíveis, e cede ao menos uma vez à publicação nacional
entre visitas regionais. Não trabalha em paralelo com uma publicação nacional
adicional, não aumenta o limite, não modifica as atualizações nacionais e não
depende de sua última página. Não cria tabela, job, endpoint ou serviço. As
chaves pequenas de estado da coleta são separadas por UF/modalidade; não são
autorização do cliente.

O cursor local avança uma página por visita, relê a cauda e periodicamente
sobrepõe uma página. Uma cauda que encolheu volta à página 1 sem declarar
cobertura. Na virada de Brasília o cursor local muda de dia, e o coletor
nacional continua encarregado da janela anterior e da recuperação geral.
Uma ausência nunca apaga nada. O upsert canônico preserva monotonicidade e
deduplicação/FTS; o piloto grava apenas editais divulgados com prazo futuro no
escopo da consulta. Tratamento de cancelamentos e retenção continuam pelo
fluxo regular. Inclui os portais realmente publicados pelo PNCP, não abre
direitos/grupos, nem torna disponíveis fontes que não enviam dados ao PNCP.

## Teste autorizado e medição

Default **OFF**. Variável opcional TURSO_PUBLICACOES_REGIONAIS_UFS: use
somente RO no primeiro ensaio autorizado. O valor admite até quatro UFs
válidas (não inclui modo "todas" nem mantém qualquer chave/seletor externo).
Os trechos 8 e 6 rodam em alternância por UF. Com uma UF e as rodadas elegíveis,
cada par volta nominalmente a cada oito minutos;
com quatro UFs, cada par volta nominalmente a cada 32 minutos.
Pausas, lease, horário irregular, dias com muitas páginas e carga/limites de
fonte podem aumentar esse tempo. O reparo pontual previamente preparado
continua a opção para IDs já sabidamente ausentes, após validar que ainda faltam.

Antes de habilitar, comparar escopo de produção, lease, plano e janela de
observação com Codex. Ativar em validação restrita e observar:
- etapas publicacoes-regionais: UF, modalidade, página, total, cauda, lidos,
  vigentes, inserções, duplicados e maior publicação presente;
- requisições e pausas da rodada, estado das publicações/atualizações nacionais,
  ritmo do cursor e quota de escrita (não comparar somente totais de tela);
- dois controles por modalidade nas UFs observadas, conferindo PNCP e a
  listagem do cliente/Turso, sem retestar requisitos por todos os portais;
- suspensos não entram pela etapa positiva, ausência de duplicação e atraso
  de publicação até presença efetiva.

Prova de candidato: npm test -- --run server/turso.test.ts, com SQLite,
código real do coletor e PNCP sintético. Nem fixture nem Preview comprovam
cobertura real. Este piloto escreve apenas no Turso existente; não corrige a
contingência Supabase, cujo coletor separado exige evidência e revisão próprias.
Se houver regressão, retirar a flag. O coletor regular volta a ocupar todos os
slots de publicações; as poucas chaves regionais ficam inertes, sem exigir
limpeza, reprocessamento integral ou rollback do banco.
