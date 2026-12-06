import type { CompraPNCP } from './pncp'
import type { ProcessoItem } from '@/types/db'
import { consultarItens } from './filtrosOportunidades'
import { partesControle } from './importarOportunidade'
import { codigoDoEdital, itensDaOportunidade, itensDoProcesso } from './fornecedoresIA'

/**
 * Itens de um processo para a busca de fornecedores: os códigos exatos do edital no PNCP (quando o processo veio de
 * uma oportunidade) e os do Cotador. Sem itens cadastrados, usa os itens do próprio edital.
 */
export async function itensDoProcessoComEdital(linhas: ProcessoItem[], controle: string | null | undefined) {
  const doEdital = new Map<number, { tipo: 'M' | 'S'; codigo: number }>()
  const partes = partesControle(controle ?? null)
  let itensEdital: ReturnType<typeof itensDaOportunidade> | null = null
  if (partes) {
    const brutos = await consultarItens({ orgaoEntidade: { cnpj: partes.cnpj }, anoCompra: Number(partes.ano), sequencialCompra: Number(partes.seq) } as CompraPNCP).catch(() => [])
    for (const i of brutos) { const c = codigoDoEdital(i); if (c) doEdital.set(i.numeroItem, c) }
    if (!linhas.length && brutos.length) itensEdital = itensDaOportunidade(brutos)
  }
  return itensEdital ?? itensDoProcesso(linhas, doEdital)
}
