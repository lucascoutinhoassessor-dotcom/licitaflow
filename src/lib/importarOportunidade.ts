import { supabase } from './supabase'
import { itemDoEdital } from './cotador'
import { consultarItens, ConsultaItensIncompleta, type ItemCompra } from './filtrosOportunidades'
import { itensDoEdital } from './itensIndice'
import { comGrupos } from './itensEdital'
import { gruposDaCompra, idCompraComprasnet } from './resultadosEdital'
import { sugestoesPadrao, type SugestaoTarefa } from './tarefasModelo'
import { dataPncp, dataPncpComoUtc, type CompraPNCP } from './pncp'
import type { Modalidade } from './dominio'
import { fetchPncp } from './pncpFetch'

/** Edital completo direto do PNCP (cnpj/ano/sequencial). */
export async function buscarCompra(cnpj: string, ano: string | number, seq: string | number, signal?: AbortSignal): Promise<CompraPNCP> {
  const r = await fetchPncp(`https://pncp.gov.br/api/consulta/v1/orgaos/${encodeURIComponent(cnpj)}/compras/${encodeURIComponent(ano)}/${encodeURIComponent(seq)}`, { signal })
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
export async function consultarItensDoEdital(compra: CompraPNCP, signal?: AbortSignal): Promise<{itens:ItemCompra[]; parcial:boolean}> {
  const id = idCompraComprasnet(compra)
  const grupos = id ? gruposDaCompra(id, signal).catch(() => ({})) : Promise.resolve({})
  let itens,parcial=false
  try { itens = await consultarItens(compra, signal, true) } catch (e) {
    if(signal?.aborted)throw e
    const oficiais=e instanceof ConsultaItensIncompleta?e.itens:[]
    const copia=await itensDoEdital(compra,signal).catch(erro=>{if(signal?.aborted)throw erro;return []})
    if(!copia.length&&!oficiais.length)throw e
    itens=[...new Map([...copia,...oficiais].map(i=>[i.numeroItem,i])).values()].sort((a,b)=>a.numeroItem-b.numeroItem)
    parcial=true
  }
  const dados: Awaited<ReturnType<typeof gruposDaCompra>> = await grupos
  signal?.throwIfAborted()
  return {itens:comGrupos(itens,dados.grupos,dados.numerosPortal),parcial}
}
export async function itensCompletos(compra: CompraPNCP, signal?: AbortSignal): Promise<ItemCompra[]> {
  return (await consultarItensDoEdital(compra,signal)).itens
}

/** Data da sessão pública (disputa): no PNCP é o fim do recebimento de propostas; o início dele não serve. */
export const sessaoDaCompra = (c: Pick<CompraPNCP, 'dataEncerramentoProposta' | 'dataAberturaProposta'>) => dataPncp(c.dataEncerramentoProposta ?? c.dataAberturaProposta)

/**
 * O que da checklist entra ao importar. Prazo vencido (impugnação, esclarecimento) fica de fora: não serve mais.
 * Tarefa de preparação com data sugerida já passada ainda precisa ser feita: com a sessão por vir, entra com a
 * hora da sessão como limite. Com a sessão já passada, só entra o que ainda tem data à frente (ex.: recurso).
 */
export function checklistDaImportacao(sugestoes: SugestaoTarefa[], sessao: string | null, agora = new Date()) {
  const sessaoFutura = !!sessao && new Date(sessao) > agora
  const tarefas = sugestoes.filter((s) => (s.tipo === 'tarefa' || !s.quando) && (s.marcada || sessaoFutura))
    .map((s) => (s.marcada ? s : { ...s, quando: sessao }))
  const prazos = sugestoes.filter((s) => s.tipo === 'prazo' && s.quando && s.marcada)
  return { tarefas, prazos }
}

export interface ResultadoPreenchimento { itens: number; prazos: number; tarefas: number; avisoItens?: string }

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
export function resumoPreenchimento(r: ResultadoPreenchimento) {
  const partes = [r.itens && plural(r.itens, 'item', 'itens'), r.prazos && plural(r.prazos, 'prazo', 'prazos'), r.tarefas && plural(r.tarefas, 'tarefa', 'tarefas')].filter(Boolean)
  return partes.length ? `Trouxe ${partes.join(', ')} do edital.` : 'O processo já tinha tudo o que o edital informa.'
}

type ProcessoImportavel = { id: string; org_id: string; empresa_id: string; modalidade: Modalidade; data_abertura: string | null }
type OpcoesPreenchimento = { signal?: AbortSignal; itens?: ItemCompra[] }
// Neste app, a busca manual e a automática no mesmo processo aguardam uma única escrita.
const preenchimentos = new Map<string, Promise<ResultadoPreenchimento>>()

/**
 * Leva ao processo o que já se sabe da oportunidade: itens com o valor de referência do órgão, a checklist pronta
 * (tarefas e prazos com datas contadas da sessão, as já vencidas ficam de fora) e o registro no histórico.
 * Pode rodar de novo: não repete item (pelo número) nem tarefa/prazo (pelo título).
 */
export function preencherProcesso(processo: ProcessoImportavel, compra: CompraPNCP, opcoes: OpcoesPreenchimento = {}): Promise<ResultadoPreenchimento> {
  const chave = JSON.stringify([processo.org_id, processo.id])
  const emCurso = preenchimentos.get(chave)
  if (emCurso) return emCurso
  const pedido = preencher(processo, compra, opcoes).finally(() => preenchimentos.delete(chave))
  preenchimentos.set(chave, pedido)
  return pedido
}

async function preencher(processo: ProcessoImportavel, compra: CompraPNCP, opcoes: OpcoesPreenchimento): Promise<ResultadoPreenchimento> {
  const base = { org_id: processo.org_id, processo_id: processo.id }
  const r: ResultadoPreenchimento = { itens: 0, prazos: 0, tarefas: 0 }

  // Processo importado antes desta correção guardou como sessão o início das propostas e/ou a hora sem fuso
  // (3 horas antes). Só acerta se a data gravada é uma dessas leituras do PNCP, para não desfazer edição do usuário.
  const sessao = sessaoDaCompra(compra)
  const gravada = processo.data_abertura ? Date.parse(processo.data_abertura) : NaN
  const importadaErrada = [dataPncpComoUtc(compra.dataAberturaProposta), dataPncpComoUtc(compra.dataEncerramentoProposta), Date.parse(dataPncp(compra.dataAberturaProposta) ?? '')].includes(gravada)
  if (sessao && importadaErrada && gravada !== Date.parse(sessao)) {
    const { error } = await supabase.from('processos').update({ data_abertura: sessao, data_limite_proposta: dataPncp(compra.dataEncerramentoProposta) }).eq('id', processo.id)
    if (error) throw error
  }

  const [itensQ, prazosQ, tarefasQ] = await Promise.all([
    supabase.from('processo_itens').select('numero_item').eq('processo_id', processo.id),
    supabase.from('prazos').select('titulo').eq('processo_id', processo.id),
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

  // Checklist pronta da modalidade (a mesma do botão da aba Tarefas), só o que ainda não venceu.
  const existentes = [...(prazosQ.data ?? []), ...(tarefasQ.data ?? [])].map((x) => x.titulo as string)
  const { tarefas: listaTarefas, prazos: listaPrazos } = checklistDaImportacao(sugestoesPadrao(sessao, existentes, new Date(), processo.modalidade), sessao)
  const tarefas = listaTarefas.map((s) => ({ ...base, titulo: s.titulo, descricao: s.descricao ?? null, vencimento: s.quando }))
  const prazos = listaPrazos.map((s) => ({ ...base, empresa_id: processo.empresa_id, tipo: s.tipoPrazo ?? 'outro', titulo: s.titulo, data_hora: s.quando!, origem: 'sistema' }))
  if (tarefas.length) { const { error } = await supabase.from('tarefas').insert(tarefas); if (error) throw error }
  if (prazos.length) { const { error } = await supabase.from('prazos').insert(prazos); if (error) throw error }
  r.tarefas = tarefas.length
  r.prazos = prazos.length

  // Histórico
  const { error } = await supabase.from('processo_eventos').insert({
    ...base, tipo: 'importacao', origem: 'sistema', titulo: 'Dados puxados do edital (PNCP)',
    descricao: [resumoPreenchimento(r), r.avisoItens].filter(Boolean).join(' '),
    dados: { pncp_controle: compra.numeroControlePNCP, ...r },
  })
  if (error) throw error
  return r
}
