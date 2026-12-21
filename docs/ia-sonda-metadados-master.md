# Sonda estrita de metadados de IA (candidata, padrão OFF)

A lista legada de modelos do Gemini tem um fallback estático para Vertex. Na versão auditada a mesma lista de quatro modelos pode aparecer após respostas HTTP 401, 403, 429 ou 503. **A lista antiga não prova que a chave está acessível**, e “Testar conexão”/“Ativar” usam geração. Nenhuma ação legada é modificada por este candidato.

## Contrato de servidor

- Ação opcional sem botão de interface. Se `IA_SONDA_MODELOS_MASTER` estiver ausente ou diferente de `1`, o POST da sonda retorna `404`, após a autenticação Master, sem consultar credenciais nem o provedor. Não existe execução automática.
- Destinos separados: `/api/agentes?agente=plataforma&destino=agentes` e `destino=assistente`. Aceita somente o JSON `{"acao":"sondar-disponibilidade","provedor":"google"}` e o JWT válido de Master já exigido pela rota. Não enviar nova chave, modelo, endpoint ou qualquer campo extra.
- A credencial ativa do destino solicitado é reutilizada em memória no servidor; nenhum dado novo é salvo, não há publicação de segredo, nem retorno dos erros brutos do provedor. Auth verifica primeiro e o limitador já existente continua valendo.
- A sonda usa apenas `GET /v1beta/models` da Gemini Developer API, host oficial fixo, sem redirecionamentos ou chamadas de geração. Faz paginação limitada com prazo único, requisição/corpo limitados e valida o JSON e os IDs antes de responder. Se o cadastro indicar configuração Vertex (projeto/região), devolve `vertex_nao_verificado` sem tentar qualquer chamada. Não fallback de provedor, lista estática ou tratamento que converta erro em disponibilidade.
- `catalogo_confirmado` exige HTTP 200, JSON válido, catálogo completo e ao menos um modelo com capacidade anunciada `generateContent`. O campo `modeloConfiguradoEncontrado` distingue se o modelo padrão consta da lista. `sem_modelos_de_geracao`, `recusado`, `limite_provedor`, `provedor_indisponivel`, `http_inesperado`, `resposta_invalida`, `catalogo_incompleto`, `transporte_indisponivel`, `credencial_indisponivel`, `vertex_nao_verificado` e `sem_conexao_ativa` não afirmam disponibilidade.
- Confirmação de catálogo não confirma geração, franquia/RPM/TPM/RPD, gratuidade, faturamento, latência de geração, leitura de anexos ou Google Search. Nenhuma mudança de fila, política, cota, rotas antigas ou banco.

## Validação e operação futura

```bash
npx vitest run server/iaSondaModelos.test.mjs server/iaFila.test.ts
```

As fixtures simulam respostas HTTP e acesso ao banco; não usam rede, segredo real ou geração. Validadas a ativação padrão OFF, negação a não-Master, seleção somente de conexão ativa, ausência de escrita, paginação real versus lista estática, formato e falhas. Precisa de homologação autenticada separada antes de propor uso no Master. Não habilitar a variável de produção por este draft.
