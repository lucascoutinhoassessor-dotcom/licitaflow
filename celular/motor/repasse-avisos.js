// Filtros interpolados no operador lógico do PostgREST só aceitam valores canônicos.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const instante = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

export function consultarPaginaDeAvisos(sb, { usuario, org, desde, ultimoId }) {
  if (!uuid.test(usuario) || !uuid.test(org) || !instante.test(desde) || (ultimoId != null && !uuid.test(ultimoId))) {
    return { data: null, error: new Error('Cursor de avisos inválido') }
  }
  const q = sb.from('notificacoes').select('id, titulo, mensagem, created_at').eq('org_id', org)
  const audiencia = `user_id.is.null,user_id.eq.${usuario}`
  if (ultimoId == null) q.or(audiencia).gt('created_at', desde)
  else q.or(`and(or(${audiencia}),or(created_at.gt.${desde},and(created_at.eq.${desde},id.gt.${ultimoId})))`)
  return q.order('created_at').order('id').limit(20)
}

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
      let resposta
      try { resposta = await consultar({ usuario, org, desde: cursor.desde, ...(cursor.ultimoId ? { ultimoId: cursor.ultimoId } : {}) }) }
      catch { return } // conexão interrompida: mantém o cursor para o próximo ciclo
      const { data, error } = resposta
      const corrente = escopo()
      if (error || corrente?.usuario !== usuario || corrente?.org !== org) return
      if (modo() !== ativo) { gravar(chave, null); return }
      const vistos = new Set()
      let ultimo = null
      for (const n of data ?? []) {
        if (!n.id || vistos.has(n.id)) continue
        vistos.add(n.id)
        // APK antigo devolve undefined. O novo confirma se o Android aceitou o aviso.
        if (notificar(String(n.titulo ?? 'LicitaForce').slice(0, 120), String(n.mensagem ?? '').slice(0, 400), 'lf-' + n.id) === false) return
        ultimo = n
        gravar(chave, { modo: ativo, desde: ultimo.created_at, ultimoId: ultimo.id })
      }
    } finally {
      pendente = false
    }
  }
}
