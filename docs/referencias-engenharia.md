# Referências de engenharia: importação e consulta isolada

A Planilha de engenharia publicada antes desta mudança calcula custos digitados. Seus links para SINAPI e SICRO não eram integração; EMOP não estava integrada. Os cálculos e as exportações existentes não usam estes importadores.

## Entrada local, sem rede

Os scripts não baixam arquivos, não executam fórmulas ou macros e não acessam Turso, Supabase, orçamentos ou o Master. Não versione arquivos de origem, saídas, catálogos ou preços no Git. Use somente arquivos que você tenha autorização para usar e mantenha o diretório de saída privado. Disponibilidade de download não é licença de redistribuição.

A preparação usa Python 3.11+ e a dependência de leitura fixada em requirements.txt. O extrator de amostra 7z do SICRO utiliza libarchive onde disponível.

    cd scripts/engenharia_referencias
    python -m pip install -r requirements.txt
    python -m unittest discover -v
    python importar_sinapi_oficial.py ARQUIVO_OFICIAL.zip PERFIL_INSPECIONADO.json SAIDA_PRIVADA/
    python importar_referencias.py MEMBRO_OFICIAL.xlsx PERFIL_INSPECIONADO.json SAIDA_PRIVADA/ --pacote ARQUIVO_OFICIAL.7z
    python consultar_snapshot.py buscar SAIDA_PRIVADA/ARQUIVO.json --codigo 104658 --tipo composicao
    python consultar_snapshot.py buscar SAIDA_PRIVADA/ARQUIVO.json --texto cimento --tipo insumo --pagina 1
    python consultar_snapshot.py comparar SAIDA_PRIVADA/ANTERIOR.json SAIDA_PRIVADA/NOVA.json

O adaptador especializado SINAPI exige competência, UF, emissão, data de verificação e situação da nota, revisão, URLs oficiais do pacote e da nota, nome do membro, SHA-256 do membro e SHA-256 do pacote, conforme chaves em validar() do módulo. O adaptador SICRO usa perfil específico do lote com âncoras, cabeçalho, aba, limites e colunas. Não use identificadores ou hashes inventados: eles são conferidos contra os arquivos de entrada. O checksum verifica integridade da cópia a partir da coleta inspecionada, não autentica a origem.

Os snapshots distinguem fonte, UF, competência, regime e revisão. Repetir edição idêntica não sobrescreve; uma nova edição fica separada. Preço ausente é nulo, e um item ausente na edição nova não prova descontinuação. A ferramenta de comparação não aplica valores ao orçamento. Os estados de saída são avaliações, não competências oficialmente distribuídas ou publicadas na plataforma.

### Verificação com arquivos reais conservados localmente

- SINAPI RJ outubro/2026 (pacote de referência CAIXA; emissão 12/11/2026), por regime: 10.710 composições (8.516 com valores e 2.194 indisponíveis) e 5.038 insumos (3.532 com valores e 1.506 indisponíveis). Pesquisa de código e descrição executada nas duas saídas. Sem confirmação de que a nota/revisão permanece a mais recente, o estado continua candidato_revisao_notas.
- O adaptador SICRO foi anteriormente conferido em relatórios sintéticos RJ de janeiro e julho/2026 do DNIT. Os lotes não nomeavam regime de desoneração e não são considerados preços ativos. O adaptador exige pacote e conferência de metadados para novos lotes.
- EMOP-RJ, SCO-Rio, ORSE, SEINFRA-CE, SETOP/SEINFRA-MG, CDHU, SIURB-SP e DER estaduais não têm importador neste conjunto. Não há importação de DBF ou XLSX direto no navegador.
- O analítico SINAPI é usado para conciliação de códigos, unidade e estado da composição. Os coeficientes/insumos analíticos não são expostos ao orçamento neste estágio.

## Componente de arquivo particular

ReferenciasEngenhariaArquivo é montado dentro da calculadora, sob a mesma chave de organização e empresa usada pelo orçamento e sob a verificação de acesso existente de Planilhas. Não usar localStorage, não transmitir ou persistir os arquivos. Ações usam somente a memória da sessão e o arquivo é lido após a indicação de autorização.

- CSV próprio UTF-8 e delimitador ponto e vírgula. Cabeçalho: codigo;descricao;unidade;tipo;categoria;custo;uf;competencia;regime. Competência AAAA-MM, uma UF/mês/regime por arquivo. Tipos composicao ou insumo. Regimes com_desoneracao, sem_desoneracao e nao_identificado. Custo pode ficar em branco; número decimal sem separador de milhar. Linhas duplicadas por tipo e código são rejeitadas.
- JSON de avaliação é gerado pelos scripts de entrada. Os metadados identificam a versão do arquivo, mas não são prova de revisão vigente. Testes e falsos estados de publicação são rejeitados. A interface não aplica preço de um candidato oficial.
- O callback opcional aoAdicionar é acionado por clique, apenas para composição própria compatível com os limites atuais da calculadora. A calculadora adiciona uma linha e registra a procedência. O custo sintético entra em Outros, sem inferir materiais, mão de obra e equipamentos; a quantidade é preenchida pelo usuário. Não altera linhas preenchidas ou regime de custos da referência e não muda o BDI. Excel e PDF preservam o arquivo, a competência e o custo de origem, e o valor adotado e a situação no momento da geração.

Não existe atualização agendada no produto, biblioteca compartilhada, persistência de orçamento, habilitação no Master, ou suporte geral a fontes adicionais nesta etapa.
