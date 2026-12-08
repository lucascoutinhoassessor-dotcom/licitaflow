# Piloto: motivos publicados em relatórios oficiais

A API aberta de resultados/homologações e os arquivos mensais de propostas não substituem os relatórios de julgamento. Uma posição, um código de situação sem dicionário verificado ou a ausência no resultado homologado **não** permite concluir que houve desclassificação ou inabilitação, nem descobrir seu motivo.

Os órgãos podem publicar relatórios completos separadamente do PNCP. Exemplo de fonte: [Contratações Diretas da SUSEP](https://www.gov.br/susep/pt-br/acesso-a-informacao/licitacoes-e-contratos/dispensas-e-inexigibilidades/contratacoes-diretas-2025). O piloto usa relatórios que tenham cabeçalho da compra e evento explícito com CNPJ, item/grupo/lote e data. Não lê chat como decisão, não tenta adivinhar o motivo e não segue links durante a consulta do usuário. CPF não é indexado.

## Gerar e revisar um índice local

Use Node.js e Poppler (pdftotext). Baixe o relatório público da página oficial, confirme o identificador da compra, e rode:

    node scripts/gerar-indice-decisoes-oficiais.mjs ./susep-90002-2025.pdf 17303906900022025 \
      https://www.gov.br/susep/pt-br/arquivos/arquivos-licitacoes-contratos/contratacoes-diretas-2025/relatorio-da-dispensa-90002_2025.pdf/@@display-file/file \
      'Relatório da Dispensa 90002/2025 (SUSEP)' 48040995000140 > indice.json

O CNPJ final é opcional; no piloto, use-o para limitar o conteúdo. O JSON contém CNPJ, identificador, tipo, escopo, número, data/hora da decisão, motivo (ou vazio), URL oficial, página e SHA-256 do PDF. Revise cada evento na página original antes de distribuir. Não use PDFs escaneados, recursos pendentes, registros sem identificadores ou documentos de outras compras como evidência. O resultado não pretende determinar a situação atual da proposta quando houve decisão posterior.

A consulta no perfil só é habilitada quando um índice revisado é configurado em ATAS_INDICE_OFICIAL_JSON. Ela cruza exatamente CNPJ e intervalo da data da decisão, sem banco novo. Remover a variável desabilita. O limite de até 55 KB/300 decisões é para prova de conceito, não é uma infraestrutura nacional. Expandir a cobertura exige aprovar as fontes, descobrir os documentos dos órgãos e automatizar uma ingestão revisada em armazenamento próprio; não depende de conectar um endpoint restrito do Compras.gov.

## Verificação controlada

O relatório oficial SUSEP 90002/2025 confirmou quatro decisões para o CNPJ testado: itens 1–4, páginas 8, 12, 15 e 19, datas 03/06 e 04/06/2025. O intervalo 08/12/2025 a 08/12/2026 excluiu as quatro, corretamente. Outro relatório oficial da SUSEP (32/2026) apresentou decisões com motivos, mas não para esse CNPJ. Sem cobertura suficiente, a ficha não deve concluir que a empresa não teve ocorrência.
