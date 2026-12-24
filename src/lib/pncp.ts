import { codigoComprasnet, portalCompra } from './portais'
import type { Modalidade } from './dominio'

export interface CompraPNCP {
  usuarioNome?: string
  linkSistemaOrigem?: string | null
  srp?: boolean
  numeroControlePNCP: string
  numeroCompra: string
  processo?: string | null
  anoCompra: number
  sequencialCompra: number
  informacaoComplementar?: string | null
  objetoCompra: string
  modalidadeId: number
  modalidadeNome: string
  orgaoEntidade: { cnpj: string; razaoSocial: string; esferaId?: string; poderId?: string }
  unidadeOrgao: { ufSigla: string; municipioNome: string; codigoIbge?: string; codigoUnidade?: string; nomeUnidade?: string }
  valorTotalEstimado: number | null
  dataPublicacaoPncp: string | null
  dataAberturaProposta: string | null
  dataEncerramentoProposta: string | null
  /** Do registro oficial (PNCP): 1 Divulgada, 2 Revogada, 3 Anulada, 4 Suspensa. Ausentes na cópia do catálogo. */
  situacaoCompraId?: number | null
  situacaoCompraNome?: string | null
  existeResultado?: boolean | null
  /** Preenchidos pelo catálogo indexado quando conhecidos. */
  modoDisputaId?: number
  materialOuServico?: 'M' | 'S' | 'MS'
  /** true quando o tipo foi deduzido do objeto (itens ainda não coletados). */
  tipoEstimado?: boolean
  /** Disputa por lote ou grupo, quando o texto do edital ou dos itens diz isso. Ausente = não identificado. */
  agrupamento?: 'lote' | 'grupo'
}

export interface FiltrosPNCP { inicio: string; fim: string; modalidade: string; uf: string; situacao?: 'abertas' | 'publicacoes' }

/** Endereço interno (no LicitaForce) da página de um edital. */
export function rotaOportunidade(c: Pick<CompraPNCP, 'orgaoEntidade' | 'anoCompra' | 'sequencialCompra'>) {
  return `/app/oportunidades/${c.orgaoEntidade.cnpj}/${c.anoCompra}/${c.sequencialCompra}`
}

export function linkCompra(c: CompraPNCP) {
  return `https://www.pncp.gov.br/app/editais/${encodeURIComponent(c.orgaoEntidade.cnpj)}/${c.anoCompra}/${c.sequencialCompra}`
}

// A modalidade e o modo oficiais são a única evidência para distinguir uma compra sem disputa.
export function contratacaoSemDisputa(id: number | null | undefined, nome: string | null | undefined, modo?: number | null) {
  const modalidade = nome?.trim().toLowerCase()
  return id === 9 || (id == null && modalidade === 'inexigibilidade')
    || (modo === 5 && (id === 8 || (id == null && modalidade === 'dispensa')))
}

export function linkPncpPorControle(controle: string | null | undefined) {
  const p = /^(\d{14})-1-(\d{1,6})\/(\d{4})$/.exec(controle ?? '')
  return p && Number(p[2]) > 0 ? `https://www.pncp.gov.br/app/editais/${p[1]}/${p[3]}/${Number(p[2])}` : null
}

export function dadosProcesso(c: CompraPNCP, empresaId: string) {
  const modalidades: Record<number, Modalidade> = { 1: 'leilao_eletronico', 2: 'dialogo_competitivo', 3: 'concurso', 10: 'manifestacao_interesse', 11: 'pre_qualificacao', 12: 'credenciamento', 13: 'leilao_presencial', 4: 'concorrencia_eletronica', 5: 'concorrencia', 6: 'pregao_eletronico', 7: 'pregao_presencial', 8: 'dispensa', 9: 'inexigibilidade' }
  // O PNCP informa dispensa sem garantir que a disputa seja eletrônica.
  return {
    empresa_id: empresaId, etapa: 'captacao', prioridade: 'media',
    modalidade: modalidades[c.modalidadeId] ?? 'outra',
    numero: codigoComprasnet(c)?.numero ?? c.numeroCompra, uasg: codigoComprasnet(c)?.uasg ?? null, objeto: c.objetoCompra,
    orgao_nome: c.orgaoEntidade.razaoSocial, orgao_cnpj: c.orgaoEntidade.cnpj,
    uf: c.unidadeOrgao?.ufSigla ?? null, municipio: c.unidadeOrgao?.municipioNome ?? null,
    pncp_controle: c.numeroControlePNCP, portal: portalCompra(c)[1], link_edital: linkCompra(c),
    valor_estimado: c.valorTotalEstimado, data_publicacao: dataPncp(c.dataPublicacaoPncp),
    // Sessão pública = fim do recebimento de propostas no PNCP (o início dele é só quando o portal passa a aceitar propostas).
    data_abertura: dataPncp(c.dataEncerramentoProposta ?? c.dataAberturaProposta), data_limite_proposta: dataPncp(c.dataEncerramentoProposta),
  }
}

const COM_FUSO = /(?:[zZ]|[+-]\d{2}:?\d{2})$/
/**
 * O PNCP manda data e hora de Brasília sem fuso ("2026-12-07T09:00:00"). Gravada assim, o banco lê como UTC e a
 * sessão aparece 3 horas antes. Converte para ISO com o fuso de Brasília (sem horário de verão desde 2019).
 */
export function dataPncp(s: string | null | undefined): string | null {
  if (!s) return null
  const t = Date.parse(COM_FUSO.test(s) ? s : /T\d/.test(s) ? `${s}-03:00` : `${s}T00:00:00-03:00`)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

/** Como a data do PNCP foi gravada antes da correção acima (sem fuso, lida como UTC): para reconhecer e acertar. */
export function dataPncpComoUtc(s: string | null | undefined): number {
  if (!s) return NaN
  return Date.parse(COM_FUSO.test(s) ? s : `${s}Z`)
}
