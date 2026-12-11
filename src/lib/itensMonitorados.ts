import { supabase } from './supabase'

export const MAX_ITENS_MONITORADOS = 20

/** Itens marcados para o vigia do programa acompanhar nesta compra do Compras.gov.br. */
export async function lerItensMonitorados(orgId: string, idCompra: string): Promise<number[]> {
  const { data, error } = await supabase.from('pav_sessoes').select('itens_monitorados').eq('org_id', orgId).eq('portal', 'comprasgov').eq('chave', idCompra).maybeSingle()
  if (error) throw new Error('Não foi possível consultar os itens monitorados.')
  return Array.isArray(data?.itens_monitorados) ? data.itens_monitorados : []
}

/**
 * Guarda a escolha na sessão da compra (pav_sessoes). Sem sessão, cria uma só de leitura ('vigia'), que não conta no
 * limite de salas do plano; com sessão, muda só os itens (não mexe na situação escolhida no Pregão ao Vivo).
 */
export async function salvarItensMonitorados(orgId: string, idCompra: string, itens: number[], titulo?: string | null) {
  const lista = [...new Set(itens)].filter(n => Number.isInteger(n) && n > 0 && n < 100000).sort((a, b) => a - b)
  if (lista.length > MAX_ITENS_MONITORADOS) throw new Error(`Escolha no máximo ${MAX_ITENS_MONITORADOS} itens.`)
  const valor = lista.length ? lista : null
  const { data, error } = await supabase.from('pav_sessoes').update({ itens_monitorados: valor }).eq('org_id', orgId).eq('portal', 'comprasgov').eq('chave', idCompra).select('id')
  if (error) throw new Error('Não foi possível salvar os itens monitorados.')
  if (data?.length || !valor) return lista
  const { error: e2 } = await supabase.from('pav_sessoes').insert({ org_id: orgId, portal: 'comprasgov', chave: idCompra, titulo: titulo?.slice(0, 300) ?? null, situacao: 'vigia', itens_monitorados: valor })
  if (e2) throw new Error(e2.message.includes('liberado') ? e2.message : 'Não foi possível salvar os itens monitorados.')
  return lista
}
