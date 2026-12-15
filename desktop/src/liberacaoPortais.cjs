// A licença é lida da conta LicitaForce, nunca do portal externo ou de permissões guardadas no disco.
const IDS_PORTAIS = Object.freeze(['comprasgov', 'bll', 'bnc', 'licitanet', 'pcp'])
const VALIDADE_MS = 150_000
const ENTITLEMENT_KEY = 'recurso-pav-portal-'
const PADRAO_SEM_REGRA = Object.freeze({ comprasgov: 'liberado' })
const CONFIRMACAO_PORTAIS = 'Não foi possível confirmar a liberação do portal. Confira a conexão e tente de novo.'

function estadoPortalDaConta(estados, id) {
  if (!IDS_PORTAIS.includes(id) || !estados) return 'oculto'
  if (estados['pregao-ao-vivo'] !== 'liberado') return 'oculto'
  const chave = ENTITLEMENT_KEY + id
  // Sem regra no Master: só o Compras.gov.br segue liberado; os outros portais ficam "em breve" (aparecem, sem abrir)
  // até o Master liberar por plano ou por cliente em Funcionalidades.
  if (!Object.prototype.hasOwnProperty.call(estados, chave)) return PADRAO_SEM_REGRA[id] ?? 'em_breve'
  const valor = estados[chave]
  return valor === 'liberado' || valor === 'em_breve' ? valor : 'oculto'
}

function criarLiberacaoPortais({ ler, conta, agora = Date.now }) {
  let validade = 0, ultimoSucesso = 0, estados = null, verificando = null, titular = null
  const limpar = () => { estados = null; validade = 0; ultimoSucesso = 0; verificando = null; titular = null }
  async function atualizar({ forcar = false } = {}) {
    const atual = conta()
    if (!atual) { limpar(); return false }
    if (verificando?.conta === atual) return verificando.promessa
    if (!forcar && titular === atual && estados && agora() - ultimoSucesso < 30_000) return true
    const pedido = { conta: atual }
    pedido.promessa = Promise.resolve().then(async () => {
      try {
        const resposta = await ler(atual.orgId)
        if (verificando !== pedido || conta() !== atual || !resposta || typeof resposta !== 'object' || Array.isArray(resposta)) return false
        estados = resposta; titular = atual; ultimoSucesso = agora(); validade = ultimoSucesso + VALIDADE_MS
        return true
      } finally {
        if (verificando === pedido) verificando = null
      }
    })
    verificando = pedido
    return pedido.promessa
  }
  function estado(id) {
    if (!IDS_PORTAIS.includes(id)) return 'oculto'
    if (!titular || conta() !== titular || !estados || agora() >= validade) return 'indisponivel'
    return estadoPortalDaConta(estados, id)
  }
  return { estado, atualizar, limpar }
}

module.exports = { estadoPortalDaConta, IDS_PORTAIS, ENTITLEMENT_KEY, VALIDADE_MS, CONFIRMACAO_PORTAIS, criarLiberacaoPortais }
