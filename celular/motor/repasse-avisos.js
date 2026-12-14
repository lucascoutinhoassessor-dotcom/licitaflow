/** Só assume o fallback se o APK normal estiver ausente ou a negação for verificável. */
export function modoDeRepasse(nativo, permissoes) {
  if (typeof nativo?.notificar !== 'function' || permissoes?.notificacoes === false || permissoes?.canalAvisos === false) return null
  const normal = permissoes?.avisosAppNormal
  if (normal === 'ausente' || normal === 'bloqueado') return normal
  if (normal != null) return null // permitido, desconhecido ou valor inesperado
  // APK anterior: mantém o repasse somente quando a ponte antiga indica ausência.
  try { return nativo.temAppLicitaforce?.() === false ? 'ausente' : null } catch { return null }
}

/** Mantém cursor por conta/organização, sem replicar o histórico quando muda o destinatário. */
export function criarRepasseDoSino({ escopo, modo, ler, gravar, agora, consultar, notificar }) {
  let pendente = false
  return async function repassar() {
    const atual = escopo()
    if (pendente || !atual) return
    const { usuario, org } = atual
    const chave = 'avisosRepasse:' + usuario + ':' + org
    const ativo = modo()
    const cursor = ler(chave, null)
    if (!ativo) {
      if (cursor) gravar(chave, null)
      return
    }
    if (cursor?.modo !== ativo || !cursor.desde) {
      gravar(chave, { modo: ativo, desde: agora() })
      return
    }
    pendente = true
    try {
      const { data, error } = await consultar({ usuario, org, desde: cursor.desde })
      const corrente = escopo()
      if (error || corrente?.usuario !== usuario || corrente?.org !== org) return
      if (modo() !== ativo) { gravar(chave, null); return }
      const vistos = new Set()
      for (const n of data ?? []) {
        if (!n.id || vistos.has(n.id)) continue
        vistos.add(n.id)
        notificar(String(n.titulo ?? 'LicitaForce').slice(0, 120), String(n.mensagem ?? '').slice(0, 400), 'lf-' + n.id)
      }
      if (data?.length) gravar(chave, { modo: ativo, desde: data[data.length - 1].created_at })
    } finally {
      pendente = false
    }
  }
}
