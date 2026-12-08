# Radar, documentos padronizados e auditoria do pregão

Implementação na cópia `licitaforce-revisao`, ramo `codex/radar-modelos-auditoria-pregao`, a partir de `e5f9bb6` e das alterações não concluídas do Claude em `lances-master`. A pasta original do Claude permanece preservada.

## Radar

Em **Agentes → Radar → Ajustar perfil**, cada empresa escolhe palavras-chave, exclusões, estados e limites de valor. Nenhum estado selecionado significa busca nacional. O botão **Buscar nacionalmente** limpa a seleção de estados. Os resultados mantêm os valores divulgados pelo edital; o sistema sinaliza valores não divulgados.

A edição de limites preserva centavos. O leitor recusa entradas monetárias malformadas. As buscas e os limites por plano continuam usando as regras existentes no banco.

## Propostas e declarações

Em **Documentos → Propostas e declarações**, ou na aba **Documentos** de um processo, o editor oferece:

- Modelos de texto do sistema e modelos da organização.
- Logo PNG/JPG e cores por empresa, com estilos executivo e clássico.
- Seleção, ordenação e edição dos itens, quantidades, unidade, marca e preços com até quatro casas decimais.
- Carregamento dos itens cadastrados no processo, usando preço proposto ou lance final; referência e custo não são usados como preço de venda automaticamente.
- Total calculado apenas sobre os itens selecionados, com aritmética decimal inteira e arredondamento por item em centavos.
- Condições comerciais, observações, dados bancários e assinatura opcionais.
- Prévia, PDF e HTML, além do salvamento do PDF na conta/processo.

O PDF preserva a proporção da logo, repete o cabeçalho da tabela nas novas páginas, mantém itens de tamanho normal na mesma página e numera as páginas. O texto das declarações deve ser conferido conforme o edital antes de assinar.

Os arquivos usam o bucket privado `arquivos` e as permissões existentes em `documentos`. Modelos usam `tipo = modelo_padronizado`; identidade visual usa `tipo = identidade_proposta` e `empresa_id`; os PDFs usam `tipo = documento_padronizado`. Modelos e identidade ficam fora da lista comum de certidões. Salvar um modelo de texto não transfere a logo de um cliente para outro.

## Pregão ao vivo

Os campos técnicos de reação e intervalo saem da tela do cliente. O master define o padrão geral ou uma exceção por organização, em segundos com precisão de milissegundos. O intervalo mínimo do portal continua prevalecendo. O cliente mantém mínimo, desconto por lance, momento de atuação e quatro casas decimais.

O programa registra lances enviados, simulações, recusas, resultados incertos, mudanças de estratégia, liga/desliga, erros, atualizações e tempo de resposta/reação. Respostas acima de três segundos são classificadas como lentas. Os eventos são diagnósticos reportados pelo programa instalado; não constituem confirmação independente do portal.

Os registros pendentes são persistidos com usuário, organização e computador no momento do evento. A confirmação de um lote não apaga eventos que chegaram enquanto o envio estava em andamento. Na troca de conta, os itens são parados e os ajustes e estratégias são separados por conta. A ausência de um ajuste previamente carregado impede lances reais.

O master encontra os ajustes e a linha do tempo na ficha de cada cliente. Pode filtrar tudo, erros, lentidão e lances, e inspecionar os detalhes de cada evento. O cursor usa horário e ID para não omitir eventos simultâneos. Falhas de sincronização e quantidade pendente aparecem a partir do sinal de vida do computador.

Registros anteriores sem identidade conhecida permanecem locais e não são atribuídos à próxima conta. A limpeza de registros enviados, quando `pg_cron` está disponível, ocorre após 90 dias. Também foi corrigida a leitura de valores decimais JSON do Compras.gov.br: `"10.50"` é interpretado como 10,50, sem multiplicação por cem.

## Publicação

Aplicar primeiro `supabase/migrations/20261209090000_pav_ajuste_master_registros.sql`. A migração acrescenta ajustes, registros, ingestão idempotente e consultas privadas do master. Depois, publicar o site e gerar/distribuir o instalador 0.2.15. O fluxo de auditoria depende da atualização do programa instalado; a implementação não acrescenta registros retroativos a versões antigas.

Esta revisão não aplicou a migração no serviço remoto, não publicou o site e não distribuiu instalador. A skill Supabase orientou a validação local das consultas e permissões; os testes usam Postgres em memória (PGlite).

## Verificação

A suíte completa `npm test` passou com 923 testes unitários e as verificações de banco e integrações. Foram acrescentados posteriormente dois testes de opções visuais e logo, aprovados na execução direcionada. O build passou e o lint terminou sem erros, com 28 avisos preexistentes de React Fast Refresh. Os exemplos de PDF foram renderizados e inspecionados visualmente.

As dependências foram recuperadas de instalações locais; a dependência ausente `undici` foi recuperada na versão do lockfile e validada pelo hash de integridade. Não houve alteração de versões no pacote principal.

A validação por interação no navegador integrado não foi concluída: a ferramenta não conseguiu acessar a prévia em localhost. Os PDFs finais foram conferidos visualmente após a renderização em PNG; o editor e os cálculos foram validados por compilação e testes. Um teste adicional cobre o arredondamento exato de frações de centavo, como 10,075 para 10,08.
