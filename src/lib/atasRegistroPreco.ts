import { supabase } from './supabase'
import { consultarItens } from './filtrosOportunidades'
import { resultadosDoEdital } from './resultadosEdital'
import type { CompraPNCP } from './pncp'

export interface AtaRegistroPreco {
  controle: string; compra: string; numero: string | null; ano: number | null
  orgaoCnpj: string; orgao: string; unidade: string | null; uf: string | null; objeto: string
  inicio: string; fim: string
  /** true/false = o órgão informou; null = não informado. */
  adesao: boolean | null
  publicacao: string | null
}
export interface FiltrosAtas { busca: string; ufs: string[]; adesao: boolean; venceEm: number | null; ordem: 'recentes' | 'vencimento' }
export const FILTROS_ATAS: FiltrosAtas = { busca: '', ufs: [], adesao: false, venceEm: null, ordem: 'recentes' }
export const PRAZOS_ATAS = [[null, 'Todas as vigentes'], [30, 'Vencem em 30 dias'], [90, '90 dias'], [180, '180 dias']] as const
export interface ResultadoAtas {
  atas: AtaRegistroPreco[]; total: number; totalLimitado: boolean; totalPaginas: number
  atualizadoEm: string | null; cargaCompleta: boolean; cargaPercentual: number
}

export async function pesquisarAtas(filtros: FiltrosAtas, pagina: number, org: string, signal?: AbortSignal): Promise<ResultadoAtas> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver as atas.')
  const r = await fetch('/api/oportunidades?acao=turso-atas-registro', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify({ filtros, pagina, org }), signal,
  })
  const corpo = await r.json().catch(() => null)
  if (!r.ok || !Array.isArray(corpo?.atas)) throw new Error(corpo?.error ?? 'Não foi possível consultar as atas agora. Tente novamente.')
  return corpo
}

function partesCompra(compra: string) {
  const p = /^(\d{14})-1-(\d+)\/(\d{4})$/.exec(compra)
  return p && { cnpj: p[1], sequencial: Number(p[2]), ano: Number(p[3]) }
}
/** Página da ata no PNCP. */
export function linkAta(a: Pick<AtaRegistroPreco, 'controle'>) {
  const p = /^(\d{14})-1-(\d+)\/(\d{4})-(\d+)$/.exec(a.controle)
  return p && `https://www.pncp.gov.br/app/atas/${p[1]}/${p[3]}/${Number(p[2])}/${Number(p[4])}`
}
/** Página do edital de origem dentro do LicitaForce. */
export function rotaEditalDaAta(a: Pick<AtaRegistroPreco, 'compra'>) {
  const p = partesCompra(a.compra)
  return p && `/app/oportunidades/${p.cnpj}/${p.ano}/${p.sequencial}`
}

export interface VencedorCompra { cnpj: string; nome: string; itens: { numero: number; descricao: string; valorUnitario: number | null }[]; total: number }
/**
 * Vencedores (1ª colocação) da compra que deu origem à ata. O PNCP não diz qual deles assinou cada ata: quando a compra
 * tem mais de um, a tela mostra todos. O cadastro de reserva fica de fora.
 */
export async function vencedoresDaCompra(compra: string, signal?: AbortSignal): Promise<{ vencedores: VencedorCompra[]; parcial: boolean }> {
  const p = partesCompra(compra)
  if (!p) return { vencedores: [], parcial: false }
  const c = { orgaoEntidade: { cnpj: p.cnpj, razaoSocial: '' }, anoCompra: p.ano, sequencialCompra: p.sequencial } as CompraPNCP
  const itens = await consultarItens(c, signal)
  const descricoes = new Map(itens.map((i) => [i.numeroItem, i.descricao ?? '']))
  const mapa = new Map<string, VencedorCompra>()
  for (const r of await resultadosDoEdital(c, itens, signal)) {
    if (r.ordem !== null && r.ordem > 1) continue
    const v = mapa.get(r.cnpj) ?? { cnpj: r.cnpj, nome: r.nome ?? 'Nome não informado', itens: [], total: 0 }
    v.itens.push({ numero: r.item, descricao: descricoes.get(r.item) ?? '', valorUnitario: r.valorUnitario })
    v.total += r.valorTotal ?? 0
    mapa.set(r.cnpj, v)
  }
  // resultadosDoEdital lê os 60 primeiros itens com resultado.
  return { vencedores: [...mapa.values()].sort((a, b) => b.total - a.total), parcial: itens.filter((i) => i.temResultado).length > 60 }
}
