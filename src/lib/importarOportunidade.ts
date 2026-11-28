import { supabase } from './supabase'
import { itemDoEdital } from './cotador'
import { consultarItens, type ItemCompra } from './filtrosOportunidades'
import { itensDoEdital } from './itensIndice'
import { comGrupos } from './itensEdital'
import { somarDiasUteis } from './juridico'
import { gruposDaCompra, idCompraComprasnet } from './resultadosEdital'
import { portalCompra } from './portais'
import type { CompraPNCP } from './pncp'
import type { TipoPrazo } from './dominio'

/** Edital completo direto do PNCP (cnpj/ano/sequencial). */
export async function buscarCompra(cnpj: string, ano: string | number, seq: string | number, signal?: AbortSignal): Promise<CompraPNCP> {
  const r = await fetch(`https://pncp.gov.br/api/consulta/v1/orgaos/${encodeURIComponent(cnpj)}/compras/${encodeURIComponent(ano)}/${encodeURIComponent(seq)}`, { signal })
  if (!r.ok) throw new Error('Não foi possível abrir este edital na fonte oficial.')
  const c = await r.json()
  if (!c?.numeroControlePNCP || !c?.orgaoEntidade?.cnpj) throw new Error('A fonte retornou o edital em formato inesperado.')
  return c as CompraPNCP
}

/** "12345678000100-1-000123/2026" → cnpj, ano e sequencial. */
export function partesControle(controle: string | null | undefined) {
  const m = /^(\d{14})-1-0*(\d+)\/(\d{4})$/.exec(controle ?? '')
  return m ? { cnpj: m[1], seq: m[2], ano: m[3] } : null
}

/** Itens com a descrição completa direto do PNCP (se a fonte falhar, usa a cópia resumida da base), com o grupo do Compras.gov quando houver. */
export async function itensCompletos(compra: CompraPNCP, signal?: AbortSignal): Promise<ItemCompra[]> {
  const id = idCompraComprasnet(compra)
  const grupos = id ? gruposDaCompra(id, signal).catch(() => ({})) : Promise.resolve({})
  let itens
  try { itens = await consultarItens(compra, signal) } catch (e) { if (signal?.aborted) throw e; itens = await itensDoEdital(compra, signal) }
  return comGrupos(itens, await grupos)
}

interface PrazoNovo { tipo: TipoPrazo; titulo: string; data_hora: string }
interface TarefaNova { titulo: string; descricao: string; vencimento: string | null }

/** Data no fim do expediente (18h de Brasília) de um dia útil contado a partir da sessão. */
function diaUtilAntes(sessao: Date, dias: number) {
  const d = somarDiasUteis(new Date(sessao.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })), -dias)
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return new Date(`${iso}T18:00:00-03:00`)
}

/**
 * Prazos que já se sabe pelo edital: envio da proposta, sessão pública e o limite para esclarecimento e impugnação
 * (3 dias úteis antes da abertura, art. 164 da Lei 14.133). Só entram os que ainda não passaram.
 */
export function prazosDoEdital(c: Pick<CompraPNCP, 'dataEncerramentoProposta' | 'dataAberturaProposta'>, agora = new Date()): PrazoNovo[] {
  const sessao = c.dataEncerramentoProposta ? new Date(c.dataEncerramentoProposta) : null
  if (!sessao || Number.isNaN(sessao.getTime())) return []
  const lista: PrazoNovo[] = [
    { tipo: 'esclarecimento', titulo: 'Último dia para pedir esclarecimento', data_hora: diaUtilAntes(sessao, 3).toISOString() },
    { tipo: 'impugnacao', titulo: 'Último dia para impugnar o edital', data_hora: diaUtilAntes(sessao, 3).toISOString() },
    { tipo: 'proposta', titulo: 'Cadastrar a proposta no portal', data_hora: sessao.toISOString() },
    { tipo: 'sessao', titulo: 'Sessão pública / disputa de lances', data_hora: sessao.toISOString() },
  ]
  return lista.filter((p) => new Date(p.data_hora) > agora)
}

/** Passos de preparação, com vencimento contado da sessão (sem vencimento se já passou). */
export function tarefasDoEdital(c: Pick<CompraPNCP, 'dataEncerramentoProposta'> & Partial<Pick<CompraPNCP, 'linkSistemaOrigem' | 'usuarioNome' | 'orgaoEntidade'>>, agora = new Date()): TarefaNova[] {
  const sessao = c.dataEncerramentoProposta ? new Date(c.dataEncerramentoProposta) : null
  const valida = sessao && !Number.isNaN(sessao.getTime()) ? sessao : null
  const venc = (dias: number) => {
    if (!valida) return null
    const d = dias === 0 ? valida : diaUtilAntes(valida, dias)
    return d > agora ? d.toISOString() : null
  }
  let portal = 'portal da licitação'
  try { if (c.orgaoEntidade) portal = portalCompra(c as CompraPNCP)[1] } catch { /* portal desconhecido */ }
  return [
    { titulo: 'Ler o edital e o termo de referência', descricao: 'Conferir objeto, exigências de habilitação, amostras, prazos de entrega e penalidades.', vencimento: venc(4) },
    { titulo: 'Decidir se vale impugnar ou pedir esclarecimento', descricao: 'Se alguma exigência restringe a participação ou está confusa, protocolar até 3 dias úteis antes da sessão.', vencimento: venc(3) },
    { titulo: 'Cotar os itens e definir custo e margem', descricao: 'Preencher o custo de cada item na aba Itens e preços para calcular o preço-limite.', vencimento: venc(2) },
    { titulo: 'Conferir certidões e documentos de habilitação', descricao: 'Ver se as certidões da empresa estão válidas até a data da sessão.', vencimento: venc(1) },
    { titulo: `Cadastrar a proposta no ${portal}`, descricao: 'Enviar a proposta e os documentos exigidos antes da abertura da sessão.', vencimento: venc(0) },
  ]
}

export interface ResultadoPreenchimento { itens: number; prazos: number; tarefas: number; avisoItens?: string }

/**
 * Leva ao processo o que já se sabe da oportunidade: itens com o valor de referência do órgão, prazos, tarefas de
 * preparação e o registro no histórico. Pode rodar de novo: não duplica itens, prazos (por tipo) nem tarefas (por título).
 */
export async function preencherProcesso(
  processo: { id: string; org_id: string; empresa_id: string },
  compra: CompraPNCP,
  opcoes: { signal?: AbortSignal; itens?: ItemCompra[] } = {},
): Promise<ResultadoPreenchimento> {
  const base = { org_id: processo.org_id, processo_id: processo.id }
  const r: ResultadoPreenchimento = { itens: 0, prazos: 0, tarefas: 0 }

  const [itensQ, prazosQ, tarefasQ] = await Promise.all([
    supabase.from('processo_itens').select('numero_item').eq('processo_id', processo.id),
    supabase.from('prazos').select('tipo').eq('processo_id', processo.id),
    supabase.from('tarefas').select('titulo').eq('processo_id', processo.id),
  ])
  for (const q of [itensQ, prazosQ, tarefasQ]) if (q.error) throw q.error

  // Itens e preços de referência
  try {
    const doEdital = opcoes.itens ?? await itensCompletos(compra, opcoes.signal)
    const existentes = new Set((itensQ.data ?? []).map((i) => i.numero_item))
    const novos = doEdital.filter((i) => !existentes.has(i.numeroItem)).map((i) => ({ ...itemDoEdital(i), ...base }))
    for (let k = 0; k < novos.length; k += 200) {
      const { error } = await supabase.from('processo_itens').insert(novos.slice(k, k + 200))
      if (error) throw error
    }
    r.itens = novos.length
    if (!doEdital.length) r.avisoItens = 'O PNCP ainda não publicou os itens deste edital.'
  } catch (e) {
    if (opcoes.signal?.aborted) throw e
    r.avisoItens = 'Não foi possível buscar os itens no PNCP agora. Use "Puxar dados do edital" no processo para tentar de novo.'
  }

  // Prazos
  const tiposExistentes = new Set((prazosQ.data ?? []).map((p) => p.tipo))
  const prazos = prazosDoEdital(compra).filter((p) => !tiposExistentes.has(p.tipo))
    .map((p) => ({ ...base, empresa_id: processo.empresa_id, origem: 'sistema', ...p }))
  if (prazos.length) {
    const { error } = await supabase.from('prazos').insert(prazos)
    if (error) throw error
  }
  r.prazos = prazos.length

  // Tarefas
  const titulos = new Set((tarefasQ.data ?? []).map((t) => t.titulo))
  const tarefas = tarefasDoEdital(compra).filter((t) => !titulos.has(t.titulo)).map((t) => ({ ...base, ...t }))
  if (tarefas.length) {
    const { error } = await supabase.from('tarefas').insert(tarefas)
    if (error) throw error
  }
  r.tarefas = tarefas.length

  // Histórico
  const partes = [r.itens && `${r.itens} ${r.itens === 1 ? 'item' : 'itens'}`, r.prazos && `${r.prazos} ${r.prazos === 1 ? 'prazo' : 'prazos'}`, r.tarefas && `${r.tarefas} ${r.tarefas === 1 ? 'tarefa' : 'tarefas'}`].filter(Boolean)
  const { error } = await supabase.from('processo_eventos').insert({
    ...base, tipo: 'importacao', origem: 'sistema',
    titulo: 'Dados puxados do edital (PNCP)',
    descricao: [partes.length ? `Trouxe ${partes.join(', ')}.` : 'Nada novo para trazer: o processo já estava completo.', r.avisoItens].filter(Boolean).join(' '),
    dados: { pncp_controle: compra.numeroControlePNCP, ...r },
  })
  if (error) throw error
  return r
}

/** Frase curta para o aviso depois de importar. */
export function resumoPreenchimento(r: ResultadoPreenchimento) {
  const partes = [r.itens && `${r.itens} ${r.itens === 1 ? 'item' : 'itens'}`, r.prazos && `${r.prazos} ${r.prazos === 1 ? 'prazo' : 'prazos'}`, r.tarefas && `${r.tarefas} ${r.tarefas === 1 ? 'tarefa' : 'tarefas'}`].filter(Boolean)
  return partes.length ? `Trouxe ${partes.join(', ')} do edital.` : 'O processo já tinha tudo o que o edital informa.'
}
