import { linkCompra, rotaOportunidade, type CompraPNCP } from '@/lib/pncp'
import { PREFIXO_CLIENTE, URL_SITE } from '@/lib/pwa'

export function linksCompartilharOportunidade(compra: CompraPNCP, permiteFonteOficial: boolean) {
  const cnpj = compra.orgaoEntidade?.cnpj
  if (!/^\d{14}$/.test(cnpj ?? '') || !Number.isInteger(compra.anoCompra) || compra.anoCompra < 2000 || compra.anoCompra > 9999
      || !Number.isSafeInteger(compra.sequencialCompra) || compra.sequencialCompra < 1) return null
  // Não copiar a URL atual: nela pode haver parâmetros, fragmentos ou identificadores privados.
  return {
    licitaForce: `${URL_SITE}${PREFIXO_CLIENTE}${rotaOportunidade(compra)}`,
    pncp: permiteFonteOficial ? linkCompra(compra) : null,
  }
}

type Destino = Pick<Navigator, 'share' | 'canShare'> | Partial<Pick<Navigator, 'share' | 'canShare'>>

export async function compartilharNoDispositivo(navegador: Destino, url: string): Promise<'enviado' | 'cancelado' | 'indisponivel'> {
  try {
    const dados = { title: 'Oportunidade de licitação', url }
    if (!navegador.share || navegador.canShare?.(dados) === false) return 'indisponivel'
    await navegador.share(dados)
    return 'enviado'
  } catch (erro) {
    return (erro as { name?: string } | null)?.name === 'AbortError' ? 'cancelado' : 'indisponivel'
  }
}

export async function copiarLinkOportunidade(navegador: Partial<Pick<Navigator, 'clipboard'>>, url: string): Promise<boolean> {
  try {
    if (!navegador.clipboard?.writeText) return false
    await navegador.clipboard.writeText(url)
    return true
  } catch {
    return false
  }
}
