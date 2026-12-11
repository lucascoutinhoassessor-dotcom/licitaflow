import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { enviarPropostas, type AtaEnviada, type PropostasColetadas } from './atas'
import manifestoExtensao from '../../extensao/manifest.json'
import { eventosDoChat, type EmpresaCitada, type MensagemChatPortal } from './chatComprasgov'
import { supabase } from './supabase'

export const VERSAO_EXTENSAO = manifestoExtensao.version
const VERSAO_MINIMA_EXTENSAO = '1.0.2'
export const PACOTE_EXTENSAO = `/licitaforce-extensao.zip?v=${VERSAO_EXTENSAO}&formato=raiz`

export type EstadoBusca =
  | { fase: 'sem-extensao' }
  | { fase: 'desatualizada' }
  | { fase: 'pronta' }
  | { fase: 'fila'; posicao: number }
  | { fase: 'buscando'; feitos: number; total: number }
  | { fase: 'ajuda'; mensagem: string }
  | { fase: 'gravando' }
  | { fase: 'concluida'; itens: number; faltaram: number }
  | { fase: 'erro'; mensagem: string }

interface MsgExtensao {
  origem: 'lf-extensao'; tipo: string; idCompra?: string; pedido?: string; versao?: string
  feitos?: number; total?: number; posicao?: number
  mensagem?: string; itens?: PropostasColetadas['itens']; faltaram?: number
}

interface BuscaAtiva {
  pedido: string
  idCompra: string
  relogio?: number
  salvando?: boolean
}

const paraExtensao = (dados: Record<string, unknown>) => window.postMessage({ origem: 'licitaforce', ...dados }, window.location.origin)

const formatoVersao = /^\d+\.\d+\.\d+(?:\.\d+)?$/

export function compararVersoesExtensao(a: string, b: string) {
  const esquerda = a.split('.').map(Number)
  const direita = b.split('.').map(Number)
  for (let i = 0; i < Math.max(esquerda.length, direita.length); i++) {
    const diferenca = (esquerda[i] ?? 0) - (direita[i] ?? 0)
    if (diferenca) return diferenca
  }
  return 0
}

export function observarVersaoExtensao(receber: (versao: string) => void) {
  const ouvir = (e: MessageEvent<MsgExtensao>) => {
    if (e.source !== window || e.origin !== window.location.origin || e.data?.origem !== 'lf-extensao' || e.data.tipo !== 'pronta') return
    const versao = e.data.versao
    if (typeof versao === 'string' && formatoVersao.test(versao)) receber(versao)
  }
  window.addEventListener('message', ouvir)
  paraExtensao({ tipo: 'ping' })
  return () => window.removeEventListener('message', ouvir)
}

function versaoCompativel(versao = '') {
  return formatoVersao.test(versao) && compararVersoesExtensao(versao, VERSAO_MINIMA_EXTENSAO) >= 0
}

/** Coordena o pedido no navegador e guarda as propostas devolvidas pelo Compras.gov.br. */
export function useBuscaPropostas(idCompra: string | null) {
  const qc = useQueryClient()
  const [estado, setEstado] = useState<EstadoBusca>({ fase: 'sem-extensao' })
  const [alvosAtuais, setAlvosAtuais] = useState<number[]>([])
  const ativa = useRef<BuscaAtiva | null>(null)
  const disponivel = useRef(false)

  const vigiar = useCallback((busca: BuscaAtiva) => {
    window.clearTimeout(busca.relogio)
    busca.relogio = window.setTimeout(() => {
      if (ativa.current !== busca) return
      ativa.current = null
      paraExtensao({ tipo: 'cancelar-busca', pedido: busca.pedido })
      setEstado({ fase: 'erro', mensagem: 'A extensão parou de responder. Clique em “Tentar novamente” para reabrir o item no Compras.gov.br.' })
    }, 25_000)
  }, [])

  const buscar = useCallback((alvos: number[]) => {
    if (!idCompra || !alvos.length || ativa.current || !disponivel.current) return false
    const busca = { pedido: crypto.randomUUID(), idCompra }
    ativa.current = busca
    setAlvosAtuais(alvos)
    setEstado({ fase: 'buscando', feitos: 0, total: alvos.length })
    vigiar(busca)
    paraExtensao({ tipo: 'buscar-propostas-v2', idCompra, pedido: busca.pedido, itens: alvos, visivel: true })
    return true
  }, [idCompra, vigiar])

  const mostrarPortal = useCallback(() => {
    if (ativa.current) paraExtensao({ tipo: 'mostrar-portal', pedido: ativa.current.pedido, idCompra: ativa.current.idCompra })
  }, [])

  useEffect(() => {
    if (!idCompra) return
    const ouvir = async (e: MessageEvent<MsgExtensao>) => {
      if (e.source !== window || e.origin !== window.location.origin || e.data?.origem !== 'lf-extensao') return
      const m = e.data
      if (m.tipo === 'pronta') {
        disponivel.current ||= versaoCompativel(m.versao)
        setEstado(s => s.fase === 'sem-extensao' || s.fase === 'desatualizada' ? { fase: disponivel.current ? 'pronta' : 'desatualizada' } : s)
        return
      }
      const busca = ativa.current
      if (!busca || busca.salvando || idCompra !== m.idCompra || busca.pedido !== m.pedido) return
      if (m.tipo === 'fila' || m.tipo === 'progresso' || m.tipo === 'ajuda' || m.tipo === 'conexao') vigiar(busca)
      if (m.tipo === 'fila') setEstado({ fase: 'fila', posicao: m.posicao ?? 1 })
      if (m.tipo === 'progresso') setEstado({ fase: 'buscando', feitos: m.feitos ?? 0, total: m.total ?? 0 })
      if (m.tipo === 'ajuda') setEstado({ fase: 'ajuda', mensagem: m.mensagem ?? '' })
      if (m.tipo !== 'concluido' && m.tipo !== 'erro') return
      window.clearTimeout(busca.relogio)
      if (!m.itens?.length) {
        ativa.current = null
        setEstado({ fase: 'erro', mensagem: m.mensagem ?? 'O Compras.gov.br ainda não retornou propostas.' })
        return
      }
      busca.salvando = true
      setEstado({ fase: 'gravando' })
      try {
        const r = await enviarPropostas({ v: 1, idCompra: busca.idCompra, itens: m.itens })
        qc.setQueryData<AtaEnviada[]>(['atas-enviadas', busca.idCompra], (atual = []) => [r, ...atual.filter(a => a.hash !== r.hash)])
        void qc.invalidateQueries({ queryKey: ['precos'] })
        void qc.invalidateQueries({ queryKey: ['atas-empresa'] })
        if (ativa.current === busca) setEstado({ fase: 'concluida', itens: r.novos, faltaram: m.faltaram ?? 0 })
      } catch (err) {
        if (ativa.current === busca) setEstado({ fase: 'erro', mensagem: err instanceof Error ? err.message : 'Não foi possível guardar as propostas.' })
      } finally {
        if (ativa.current === busca) ativa.current = null
      }
    }
    window.addEventListener('message', ouvir)
    paraExtensao({ tipo: 'ping' })
    return () => {
      window.removeEventListener('message', ouvir)
      const busca = ativa.current
      if (!busca) return
      window.clearTimeout(busca.relogio)
      paraExtensao({ tipo: 'cancelar-busca', pedido: busca.pedido })
      ativa.current = null
    }
  }, [idCompra, qc, vigiar])

  return { estado, buscar, mostrarPortal, alvosAtuais }
}

// ---- Chat público do Compras.gov.br (extensão 1.1.0+) ----

const VERSAO_MINIMA_CHAT = '1.1.0'

export type EstadoLeituraChat =
  | { fase: 'sem-extensao' }
  | { fase: 'desatualizada' }
  | { fase: 'pronta' }
  | { fase: 'fila'; posicao: number }
  | { fase: 'lendo'; paginas: number; mensagens: number }
  | { fase: 'ajuda'; mensagem: string }
  | { fase: 'gravando' }
  | { fase: 'concluida'; mensagens: number; gravadas: number; parcial: boolean }
  | { fase: 'erro'; mensagem: string }

interface MsgChatExtensao {
  origem: 'lf-extensao'; tipo: string; idCompra?: string; pedido?: string; versao?: string
  paginas?: number; mensagens?: unknown; posicao?: number; mensagem?: string; parcial?: boolean
}

interface AlvoLeituraChat { orgId: string; idCompra: string; titulo?: string | null; empresas?: EmpresaCitada[] }

/** Grava as mensagens lidas numa sessão "vigia" do Pregão ao Vivo; o banco gera os avisos da Sentinela. */
export async function gravarChatComprasgov(alvo: AlvoLeituraChat, mensagens: MensagemChatPortal[]) {
  const eventos = await eventosDoChat(mensagens, { empresas: alvo.empresas })
  const { error: e1 } = await supabase.from('pav_sessoes')
    .upsert({ org_id: alvo.orgId, portal: 'comprasgov', chave: alvo.idCompra, titulo: alvo.titulo?.slice(0, 300) ?? null, situacao: 'vigia' }, { onConflict: 'org_id,portal,chave', ignoreDuplicates: true })
  if (e1) throw new Error(e1.message.includes('liberado') ? e1.message : 'Não foi possível registrar o acompanhamento do chat.')
  const { data: sessao, error: e2 } = await supabase.from('pav_sessoes').select('id, situacao').eq('org_id', alvo.orgId).eq('portal', 'comprasgov').eq('chave', alvo.idCompra).maybeSingle()
  if (e2 || !sessao) throw new Error('Não foi possível registrar o acompanhamento do chat.')
  // Respeita a decisão do usuário: compra pausada ou encerrada no Pregão ao Vivo não volta a ser gravada.
  if (sessao.situacao !== 'vigia' && sessao.situacao !== 'acompanhando') throw new Error('O acompanhamento desta compra está pausado ou encerrado no Pregão ao Vivo. Retome-o lá para gravar o chat.')
  let gravadas = 0
  for (let i = 0; i < eventos.length; i += 100) {
    const lote = eventos.slice(i, i + 100).map(e => ({ ...e, sessao_id: sessao.id, org_id: alvo.orgId }))
    const { data, error } = await supabase.from('pav_eventos').upsert(lote, { onConflict: 'sessao_id,impressao', ignoreDuplicates: true }).select('id')
    if (error) throw new Error('Não foi possível gravar as mensagens do chat.')
    gravadas += data?.length ?? 0
  }
  await supabase.from('pav_sessoes').update({ extensao_lida_em: new Date().toISOString() }).eq('id', sessao.id)
  return { mensagens: eventos.length, gravadas }
}

/** Pede à extensão a leitura do chat público de uma compra e grava o resultado. */
export function useLeituraChatComprasgov(alvo: AlvoLeituraChat | null) {
  const qc = useQueryClient()
  const [estado, setEstado] = useState<EstadoLeituraChat>({ fase: 'sem-extensao' })
  const ativa = useRef<BuscaAtiva | null>(null)
  const disponivel = useRef(false)
  const alvoAtual = useRef(alvo)
  alvoAtual.current = alvo
  const idCompra = alvo?.idCompra ?? null

  const vigiar = useCallback((leitura: BuscaAtiva) => {
    window.clearTimeout(leitura.relogio)
    leitura.relogio = window.setTimeout(() => {
      if (ativa.current !== leitura) return
      ativa.current = null
      paraExtensao({ tipo: 'cancelar-busca', pedido: leitura.pedido })
      setEstado({ fase: 'erro', mensagem: 'A extensão parou de responder. Clique em “Ler o chat” para tentar de novo.' })
    }, 25_000)
  }, [])

  const ler = useCallback(() => {
    if (!idCompra || ativa.current || !disponivel.current) return false
    const leitura = { pedido: crypto.randomUUID(), idCompra }
    ativa.current = leitura
    setEstado({ fase: 'lendo', paginas: 0, mensagens: 0 })
    vigiar(leitura)
    paraExtensao({ tipo: 'ler-chat-comprasgov', idCompra, pedido: leitura.pedido, visivel: false })
    return true
  }, [idCompra, vigiar])

  const mostrarPortal = useCallback(() => {
    if (ativa.current) paraExtensao({ tipo: 'mostrar-portal', pedido: ativa.current.pedido, idCompra: ativa.current.idCompra })
  }, [])

  useEffect(() => {
    if (!idCompra) return
    const ouvir = async (e: MessageEvent<MsgChatExtensao>) => {
      if (e.source !== window || e.origin !== window.location.origin || e.data?.origem !== 'lf-extensao') return
      const m = e.data
      if (m.tipo === 'pronta') {
        disponivel.current ||= formatoVersao.test(m.versao ?? '') && compararVersoesExtensao(m.versao!, VERSAO_MINIMA_CHAT) >= 0
        setEstado(s => s.fase === 'sem-extensao' || s.fase === 'desatualizada' ? { fase: disponivel.current ? 'pronta' : 'desatualizada' } : s)
        return
      }
      const leitura = ativa.current
      if (!leitura || leitura.salvando || idCompra !== m.idCompra || leitura.pedido !== m.pedido) return
      if (['fila', 'progresso-chat', 'ajuda', 'conexao'].includes(m.tipo)) vigiar(leitura)
      if (m.tipo === 'fila') setEstado({ fase: 'fila', posicao: m.posicao ?? 1 })
      if (m.tipo === 'progresso-chat') setEstado({ fase: 'lendo', paginas: m.paginas ?? 0, mensagens: typeof m.mensagens === 'number' ? m.mensagens : 0 })
      if (m.tipo === 'ajuda') setEstado({ fase: 'ajuda', mensagem: m.mensagem ?? '' })
      if (m.tipo !== 'concluido' && m.tipo !== 'erro') return
      window.clearTimeout(leitura.relogio)
      if (m.tipo === 'erro' || !Array.isArray(m.mensagens)) {
        ativa.current = null
        setEstado({ fase: 'erro', mensagem: m.mensagem ?? 'O Compras.gov.br não mostrou o chat desta compra.' })
        return
      }
      const destino = alvoAtual.current
      if (!destino || destino.idCompra !== leitura.idCompra) { ativa.current = null; return }
      leitura.salvando = true
      setEstado({ fase: 'gravando' })
      try {
        const r = await gravarChatComprasgov(destino, m.mensagens as MensagemChatPortal[])
        void qc.invalidateQueries({ queryKey: ['sentinela-canais'] })
        if (ativa.current === leitura) setEstado({ fase: 'concluida', ...r, parcial: !!m.parcial })
      } catch (err) {
        if (ativa.current === leitura) setEstado({ fase: 'erro', mensagem: err instanceof Error ? err.message : 'Não foi possível gravar o chat.' })
      } finally {
        if (ativa.current === leitura) ativa.current = null
      }
    }
    window.addEventListener('message', ouvir)
    paraExtensao({ tipo: 'ping' })
    return () => {
      window.removeEventListener('message', ouvir)
      const leitura = ativa.current
      if (!leitura) return
      window.clearTimeout(leitura.relogio)
      paraExtensao({ tipo: 'cancelar-busca', pedido: leitura.pedido })
      ativa.current = null
    }
  }, [idCompra, qc, vigiar])

  return { estado, ler, mostrarPortal }
}
