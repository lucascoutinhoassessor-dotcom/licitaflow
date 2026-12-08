# Piloto: propostas oficiais por CNPJ

Protótipo local para provar a consulta por CNPJ sem procurar só por resultados homologados a seu favor. Não faz login, não baixa arquivos automaticamente, não guarda nome de participante ou CPF e não escreve em produção. Não integra a ficha ainda.

1. Baixe o ZIP mensal do [repositório oficial](https://repositorio.dados.gov.br/seges/comprasgov/propostas/).
2. Execute `python scripts/propostas-abertas/indexar_propostas.py --db piloto.sqlite indexar propostas-2026-03.csv.zip 2026-03`.
3. Execute `python scripts/propostas-abertas/indexar_propostas.py --db piloto.sqlite consultar CNPJ`.

O CSV contém propostas de itens homologados, inclusive não vencedoras, desde 2022. O período representa a inclusão do item conforme a documentação, não a data da decisão. Situação em código é mantida como publicada; o motivo não consta no CSV. Use uma ata ou termo para justificar qualquer decisão, nunca infira a partir da referência, preço ou posição. Uma compra pode conter propostas vencedoras e não vencedoras ao mesmo tempo.

A amostra real de 2026-03 foi processada em lotes: 1.718.994 linhas de CNPJ, sem linhas incompletas, e 1.931 identificações não empresariais ignoradas. SQLite local de cerca de 237 MiB, consulta indexada em menos de um segundo. Esses números são do piloto em um arquivo específico, não uma medição de cobertura nacional.

Para levar à ficha, indexe por partição em um processo em segundo plano, não baixe o CSV na requisição do usuário. A ficha deve cruzar CNPJ/compra/item com atas e manter sempre a fonte do motivo e a cobertura disponível. Não entrar com migração ou importação de produção neste piloto.
