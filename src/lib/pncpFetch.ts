// O PNCP responde em pncp.gov.br e em www.pncp.gov.br. Em 19/12/2026 o certificado de pncp.gov.br saiu só para
// www.pncp.gov.br e o navegador recusava a conexão. Quando um endereço nem chega a responder, tenta o outro e
// passa a preferir o que respondeu por alguns minutos. O PNCP devolve os links com "www": é o endereço padrão.
// Mesma regra de server/pncpHost.js.
const HOSTS = ['pncp.gov.br', 'www.pncp.gov.br']
const PADRAO = 'www.pncp.gov.br'
const LEMBRAR_MS = 10 * 60_000
let preferido: { host: string; ate: number } | null = null

export function esquecerHostPncp() { preferido = null }

export async function fetchPncp(endereco: string, opcoes?: RequestInit): Promise<Response> {
  let url: URL
  try { url = new URL(endereco) } catch { return fetch(endereco, opcoes) }
  if (!HOSTS.includes(url.hostname)) return fetch(endereco, opcoes)
  url.hostname = preferido && preferido.ate > Date.now() ? preferido.host : PADRAO
  try {
    return await fetch(url.toString(), opcoes)
  } catch (erro) {
    if (opcoes?.signal?.aborted) throw erro
    const alternativa = new URL(url)
    alternativa.hostname = HOSTS.find((h) => h !== url.hostname)!
    const r = await fetch(alternativa.toString(), opcoes).catch(() => { throw erro })
    preferido = { host: alternativa.hostname, ate: Date.now() + LEMBRAR_MS }
    return r
  }
}
