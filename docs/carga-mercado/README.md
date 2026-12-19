# Ensaio isolado de carga da Análise de mercado

> Em uso desde 11/12/2026: a **carga diária** pela API do Compras.gov, descrita em [carga-diaria.md](carga-diaria.md). O ensaio abaixo (fila no banco e worker separado) continua desligado.

Esta entrega **não aplicou migração, não criou cron no serviço e não habilitou
nenhum coletor em produção**. O banco de Oportunidades/Turso e seus controles
não são consultados nem alterados por este fluxo.

- Banco: dois acervos privados (homologadas e PCA), fila independente, uma
  execução por vez e token de reserva. Validação e troca da versão em uma
  transação. Falhas/queda de cobertura mantêm o artefato ativo, ou o publicado
  no aplicativo se ainda não houver ativo. A atualização idêntica não muda a
  data da última carga nova.
- Agenda: 01, 07, 10, 13, 16, 19 e 22, fuso America/Sao_Paulo. Invocação curta e
  recorrente do worker é necessária para descobrir a janela e pegar pedidos
  manuais fora dela. Uma janela automática concluída não enfileira outra.
  Entrega manual não precisa estar na janela; usa a mesma fila e limitador.
- Tela proposta: Master → Integrações e aplicativo → Base da Análise de
  mercado. Dois botões no padrão do coletor existente; bloqueados sem worker
  conectado. Os controles de Oportunidades continuam no bloco original.
- Consumo: flags servidor/cliente MERCADO_CARGA_DINAMICA e
  VITE_MERCADO_CARGA_DINAMICA são opt-in; login/liberação no Master checados;
  chaves de serviço ficam fora do cliente. Sem dados dinâmicos válidos, os
  snapshots do release continuam servindo mapa, indicadores e PCA.
- Validador e consumidor processam artefatos *já coletados e saneados*.
  O digest garante integridade, não origem oficial. O produtor deve vincular
  snapshots à lista de consultas/fontes verificadas, atualizar os dois
  artefatos de homologadas juntos, não copiar a base estática como se fosse
  carga nova, e respeitar os limites de volume/cobertura.
- Antes de ativar: validar ambiente de staging e backup restaurável; testar
  produtor automatizado com PNCP/SEGES em volume controlado, retenção e
  tratamento explícito de correções/cancelamentos; medir carga de API,
  armazenamento e tempo. Fazer implantação separada e acompanhar a primeira
  rodada bem-sucedida antes de prometer calendário de cobertura.

## Executor separado para homologação

`scripts/rodar-mercado-independente.mjs` oferece rodada única ou
`--acompanhar-fontes CAMINHO_CACHE`, usando o mesmo processador. Requer
`MERCADO_WORKER_AUTORIZADO=1` no servidor isolado. A cada consulta a fila
decide se há pedido manual ou se cabe uma rodada automática nos horários.
O flag automático do banco nasce desligado, e a versão estática permanece
ativa até existir uma carga dinâmica aprovada.

O produtor PCA é incremental, limitado a até três CNPJs/ano por rodada.
O produtor das homologadas usa até dois arquivos mensais da SEGES por tipo,
com cache condicional e reconciliação pelo dia de homologação. Use um
diretório privado e dedicado (modo 0700), fora do pacote publicado e do
controle de versão. Retenha apenas as partições operacionais e remova o
cache bruto das sondagens descartadas. Nenhum
caminho consulta Turso. São produtores limitados: séries históricas
maiores, reprocessamento de cancelamentos e ampliação nacional exigem
partições persistentes e auditoria separadas antes do uso contínuo.
