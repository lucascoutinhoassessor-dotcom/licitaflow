type Falha = { code?: string; name?: string; message?: string } | null

function sessaoInvalida(erro: Falha): boolean {
  return ['user_not_found', 'session_not_found', 'bad_jwt', 'refresh_token_not_found', 'refresh_token_already_used'].includes(erro?.code ?? '')
    || erro?.name === 'AuthSessionMissingError'
}

function autorRemovido(erro: Falha): boolean {
  return erro?.code === '23503' && /\borganizations_created_by_fkey\b/.test(erro.message ?? '')
}

/** A sessão em cache não prova que o usuário ainda existe no servidor. Nunca tenta criar novamente em caso de falha. */
export async function criarOrgComSessaoValida(
  usuarioAtual: string,
  confirmar: () => PromiseLike<{ data: { user: { id: string } | null }; error: Falha }>,
  criar: () => PromiseLike<{ data: string | null; error: Falha }>,
): Promise<{ tipo: 'criada'; id: string } | { tipo: 'reentrar' | 'conta_mudou' }> {
  const auth = await confirmar()
  if (auth.error) {
    if (sessaoInvalida(auth.error)) return { tipo: 'reentrar' }
    throw auth.error
  }
  if (!auth.data.user) return { tipo: 'reentrar' }
  if (auth.data.user.id !== usuarioAtual) return { tipo: 'conta_mudou' }

  const r = await criar()
  if (r.error) {
    // A conta também pode ser excluída entre a verificação de sessão e o insert do banco.
    if (autorRemovido(r.error) || sessaoInvalida(r.error)) return { tipo: 'reentrar' }
    throw r.error
  }
  if (!r.data) throw new Error('Não conseguimos confirmar a criação da organização. Atualize a página antes de tentar de novo.')
  return { tipo: 'criada', id: r.data }
}
