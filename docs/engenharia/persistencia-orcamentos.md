# Candidato de persistência privada de orçamentos

**Não aplicar em produção.** O SQL está fora de `supabase/migrations` e não é executado por deploy. Não é integração da interface nem entrega de persistência ao cliente. Nenhum banco real, grant existente, plano ou variável foi modificado.

## Ensaio local

Na raiz do repositório, com as dependências definidas já disponíveis:

```bash
node scripts/test-planilhas-engenharia-persistencia.mjs
```

PGlite abre um Postgres local em memória. São fixtures de duas organizações, três empresas e cinco usuários; as definições de `can_write`, `is_member`/`has_role` e `modulo_liberado` vêm das migrações do repositório. O cenário modela o vencimento de trial numa fixture, não roda checkout, Auth ou PostgREST reais. A suíte verifica dois desafios simultâneos pela mesma revisão na mesma instância PGlite (uma revisão aceita, outra rejeitada), mas o cliente PGlite serializa consultas: o ensaio não comprova bloqueios sob duas conexões Postgres distintas.

## Estrutura

- Três tabelas privadas no Supabase já existente para ACL por empresa, orçamentos e suas versões; sem novo serviço, sem reaproveitar as tabelas de habilitação.
- As RPCs propostas verificam sessão, `can_write`, organização ativa, dois controles de módulo/cliente/plano e empresa ativa vinculada. Leitores não acessam nem leitura. Owner/admin da organização administram somente as suas empresas. Membros são negados sem concessão explícita daquela empresa. Nenhum grant direto à tabela; SELECT/alterações passam pelas RPCs filtradas por organização e empresa.
- `planilhas_engenharia_acesso` permite concessão/revogação explícita. `planilhas_engenharia_orcamentos` oferece `listar`, `historico`, `ler` e `salvar`. O payload v1 contém `formato`, `titulo`, `itens`, `bdi` e opcional `referencias`, sem anexos ou logos binários. A validação aqui protege estrutura e tamanho, não substitui as validações técnicas e de cálculo da interface.
- Criar: revisão esperada `0`, ID ausente e um UUID estável para a operação. Alterar/restaurar: ID + revisão atual esperada + UUID da operação; restauração recebe a revisão anterior e acrescenta outra versão. Reenvio de uma operação já gravada ou salvamento sem mudança não duplica versões. Alteração defasada recebe `40001`; a interface deve orientar a reabrir/reconciliar o orçamento, jamais tentar gravar silenciosamente por cima.
- Limites iniciais só para este candidato: 60 itens, 64 KiB por versão, 12 versões por orçamento, 30 orçamentos e 1 MiB de conteúdo lógico por organização. Ultrapassar um limite rejeita a gravação; não há purga automática para abrir espaço. Exclusão de entidade no fluxo administrativo existente continua seguindo suas FKs. Não é uma estimativa de espaço em disco: TOAST, índices, WAL, bloat e multiplicidade de organizações exigem medição própria.

## Portões antes de qualquer publicação

1. Obter janela de revisão e integração de interface separada, sem competir com exportação/referências. Definir UX de seleção explícita de empresa, concessão/revogação visível, limites, eventual descarte autorizado e "histórico indisponível" quando não permitido. Sem empresa selecionada, não gravar.
2. Em checkout isolado, gerar migração com `supabase migration new`, portar o SQL, revisar grants e verificar se o nome/contrato é compatível com o esquema efetivo. Testar HTTP/PostgREST com sessões e papéis reais em homologação, incluindo admin de plataforma sem vínculo, acesso cruzado, revogação, usuário anônimo, funcionalidade desabilitada e duas conexões concorrentes (inclusive corrida de quota).
3. Medir impacto físico e margem de capacidade na infraestrutura perto do limite, sem alterar um banco real durante este ensaio. Fixar orçamento global/volume de clientes piloto, observabilidade e estratégia de rollback antes de liberar a escrita. Não confundir limite lógico de 1 MiB por organização com limite global no banco.
4. Não mover para a pasta de migrações, aplicar SQL ou expor a UI só porque o draft está verde.
