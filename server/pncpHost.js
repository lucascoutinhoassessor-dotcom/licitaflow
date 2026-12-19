// O PNCP responde em pncp.gov.br e em www.pncp.gov.br. Em 19/12/2026 o certificado novo de pncp.gov.br saiu só para
// www.pncp.gov.br: toda chamada ao endereço sem "www" falhava na conferência do certificado (antes de qualquer
// resposta HTTP), e a ficha da empresa ficou sem atas, marcas e contratos. Quando a conexão com um dos dois endereços
// falha, tentamos o outro e passamos a preferir o que respondeu por alguns minutos. Como o próprio PNCP passou a
// devolver os links com "www", ele é o endereço padrão; o sem "www" fica como alternativa.

const HOSTS = ['pncp.gov.br', 'www.pncp.gov.br']
const PADRAO = 'www.pncp.gov.br'
const LEMBRAR_MS = 10 * 60_000
let preferido = null // { host, ate }

const outroHost = (host) => HOSTS.find((h) => h !== host)

/** Para testes. */
export function esquecerHostPncp() { preferido = null }

/**
 * Envolve um fetch: URLs do PNCP ganham uma segunda tentativa no outro endereço quando a primeira nem chega a
 * responder (certificado, DNS, conexão recusada). Respostas HTTP (404, 500...) voltam como vieram.
 */
export function comHostAlternativoPncp(fetcher = fetch, { agora = Date.now } = {}) {
  return async function fetchPncpResiliente(entrada, opcoes) {
    let url
    try { url = new URL(typeof entrada === 'string' || entrada instanceof URL ? String(entrada) : entrada.url) } catch { return fetcher(entrada, opcoes) }
    if (!HOSTS.includes(url.hostname)) return fetcher(entrada, opcoes)
    url.hostname = preferido && preferido.ate > agora() ? preferido.host : PADRAO
    try {
      return await fetcher(url.toString(), opcoes)
    } catch (erro) {
      if (opcoes?.signal?.aborted) throw erro
      const alternativa = new URL(url)
      alternativa.hostname = outroHost(url.hostname)
      const r = await fetcher(alternativa.toString(), opcoes).catch(() => { throw erro })
      preferido = { host: alternativa.hostname, ate: agora() + LEMBRAR_MS }
      return r
    }
  }
}

export const fetchPncpResiliente = (entrada, opcoes) => comHostAlternativoPncp(globalThis.fetch)(entrada, opcoes)
