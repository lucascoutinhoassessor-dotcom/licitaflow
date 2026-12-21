# Persistência privada de Planilhas: candidato isolado, padrão OFF

**Não aplicar ou publicar.** Esta branch é derivada do head de #218 e preserva suas exportações, BDI próprio e procedência. A proposta de #219 foi integrada à interface e ensaiada localmente. O SQL continua **fora de `supabase/migrations`**, sem alteração de infra, dados, credenciais ou permissões existentes. A ausência de `VITE_PLANILHAS_PERSISTENCIA=1` deixa a experiência atual e não chama os RPCs. Mesmo em homologação com a chave ligada, a falta de RPC não impede editar/exportar.

## Como reproduzir

Na raiz do checkout, com dependências do projeto instaladas:
```bash
node scripts/test-planilhas-engenharia-persistencia.mjs
node scripts/planilhas-persistencia-qa/servidor.mjs
```

Em outro terminal, com Python Playwright, openpyxl, PyMuPDF e Chromium disponíveis:
```bash
CHROMIUM_EXECUTABLE=/caminho/para/chromium python scripts/planilhas-persistencia-qa/teste.py
```

Para cenário OFF, reinicie **só a fixture local** e passe `PLANILHAS_QA_OFF=1` aos dois comandos do ensaio de navegador. O servidor escuta apenas `127.0.0.1:54130` (ou `PLANILHAS_QA_PORT`), com sessões e credenciais exclusivamente fictícias. A rota React `/app/planilhas`, os provedores de sessão/organização, o cliente HTTP Supabase e os componentes de exportação são os do app. O adaptador HTTP emula endpoints Auth/PostgREST e executa os RPCs candidatos de verdade no PGlite em memória. O teste não inicia a plataforma Auth/PostgREST real nem usa produção.

**Verificado localmente:** 10 grupos SQL, TypeScript dos arquivos transitivos da rota; Chromium no fluxo de persistência com duas empresas, usuário owner e membro com grant, ACK perdido após a gravação e pedido refeito com mesma chave, reload/reabertura, histórico/restore imutável, limite sem excluir versões, comportamento sem RPC e OFF sem nenhuma chamada. Downloads reais XLSX/PDF após restaurar: BDI de 10%, custo total R$ 3.437,78 e identificação do processo preservada.

## Isolamento e capacidade

Sessão, papel, plano/cliente, organização e empresa ativa verificados nos RPCs. Leitor não vê orçamentos persistidos; membro só com concessão explícita por empresa. Owner/admin legítimos da organização administram suas empresas. Nenhum acesso direto às tabelas, dado do logo, anexos binários, autosave oculto ou gravação sem confirmação. Versões são imutáveis; a restauração acrescenta nova versão. Limites propostos: 60 itens, 64 KiB por versão, 12 versões, 30 orçamentos e 1 MiB lógico por organização. Sem purge automático. Revogações e versão esperada são verificadas no backend; o ensaio de concorrência usa chamadas concorrentes do mesmo cliente PGlite, não prova bloqueio com duas sessões SQL independentes.

No PGlite, as três tabelas vazias com índices/TOAST somaram **65.536 bytes (64 KiB)** por `pg_total_relation_size`; após os cenários, incluindo 60 itens × 12 versões, foram **335.872 bytes (328 KiB)**. Um orçamento sintético representativo respondeu por 298.046 bytes lógicos. Não inclui WAL, bloat, margens do servidor ou a variabilidade da compressão. A margem em produção aferida separadamente pela equipe foi cerca de 43 KiB ante a meta de 410 MiB, inferior até à estrutura vazia. **Não migrar, não ativar e não executar operações destrutivas para abrir espaço.** Para piloto de uma org, usar 2 MiB de folga dedicada como orçamento preliminar conservador, além de folga operacional; para seis, começar com ≥12 MiB dedicados. Isso não é limite físico garantido. Medir carga real representativa e definir teto global de pilotos antes de qualquer ativação.

## Portão de release separado

1. Manter a flag OFF. Em checkout/teste não vinculado, foi possível gerar esqueleto com CLI Supabase 2.79.0 de release oficial, checksum verificado, por `supabase migration new planilhas_engenharia_orcamentos`. O arquivo vazio gerado foi mantido no temporário e não foi aplicado. Seu timestamp 21/12 precede migrações já versionadas com 23/12. Na janela futura, conferir ordenação com o ledger e gerar uma migração aditiva oficial em sequência válida, sem reaplicar versões nem improvisar `--include-all`.
2. Em ambiente de homologação não produtivo com headroom medido, revisar e aplicar apenas a nova migração. Testar Auth/PostgREST real, duas conexões simultâneas, ACL de membro (concessão/revogação geridas por owner/admin), quotas e isolamento de rede. Requer procedimento seguro de administração de ACL; este candidato tem RPC, não interface de administração.
3. Confirmar capacidade livre e rollout limitado sem gasto adicional nem alterações em outras rotinas. Só depois de autorização e validações, via PR final, considerar a flag para piloto. A etapa atual não altera Supabase, chave, plano, Vercel ou `main`.
