/** Ações em lote na lista de processos. O histórico de etapa é gravado pelo trigger do banco, como no arrastar. */
export type AcaoLote = { tipo: 'arquivar' } | { tipo: 'desarquivar' } | { tipo: 'mover'; chave: string }

interface ProcessoLote { id: string; arquivado_em: string | null }

/**
 * Campos gravados em cada processo. Mover segue a mesma regra do Kanban:
 * coluna do cliente ("c:<id>") muda só a coluna; etapa muda a etapa e solta a coluna do cliente.
 */
export function dadosDoLote(acao: AcaoLote, agora = new Date()): Record<string, unknown> {
  if (acao.tipo === 'arquivar') return { arquivado_em: agora.toISOString() }
  if (acao.tipo === 'desarquivar') return { arquivado_em: null }
  return acao.chave.startsWith('c:') ? { coluna_id: acao.chave.slice(2) } : { etapa: acao.chave, coluna_id: null }
}

/** Só os processos em que a ação muda algo: arquivar não reescreve a data de quem já estava arquivado. */
export function idsAplicaveis(acao: AcaoLote, selecionados: ProcessoLote[]): string[] {
  if (acao.tipo === 'arquivar') return selecionados.filter((p) => !p.arquivado_em).map((p) => p.id)
  if (acao.tipo === 'desarquivar') return selecionados.filter((p) => p.arquivado_em).map((p) => p.id)
  return selecionados.map((p) => p.id)
}

export function alternarSelecao(atual: ReadonlySet<string>, id: string): Set<string> {
  const novo = new Set(atual)
  if (novo.has(id)) novo.delete(id)
  else novo.add(id)
  return novo
}

/** "Selecionar todos" sobre o que está visível: se todos já estão marcados, desmarca esses; senão marca todos. */
export function alternarTodos(atual: ReadonlySet<string>, visiveis: string[]): Set<string> {
  const novo = new Set(atual)
  const todos = visiveis.length > 0 && visiveis.every((id) => novo.has(id))
  for (const id of visiveis) {
    if (todos) novo.delete(id)
    else novo.add(id)
  }
  return novo
}
