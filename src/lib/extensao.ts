import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { enviarPropostas, type AtaEnviada, type PropostasColetadas } from './atas'
import manifestoExtensao from '../../extensao/manifest.json'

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
export function useBuscaPropostas(idCompra: string | null, itens: number[], automatico: boolean) {
  const qc = useQueryClient()
  const [estado, setEstado] = useState<EstadoBusca>({ fase: 'sem-extensao' })
  const [alvosAtuais, setAlvosAtuais] = useState<number[]>([])
  const ativa = useRef<BuscaAtiva | null>(null)
  const disponivel = useRef(false)
  const tentouAutomatico = useRef<string | null>(null)
  const listaItens = useRef(itens)
  listaItens.current = itens

  const vigiar = useCallback((busca: BuscaAtiva) => {
    window.clearTimeout(busca.relogio)
    busca.relogio = window.setTimeout(() => {
      if (ativa.current !== busca) return
      ativa.current = null
      paraExtensao({ tipo: 'cancelar-busca', pedido: busca.pedido })
      setEstado({ fase: 'erro', mensagem: 'A extensão parou de responder. Clique em “Tentar novamente” para reabrir o item no Compras.gov.br.' })
    }, 25_000)
  }, [])

  const buscar = useCallback((alvos = listaItens.current, visivel = false) => {
    if (!idCompra || !alvos.length || ativa.current || !disponivel.current) return false
    const busca = { pedido: crypto.randomUUID(), idCompra }
    ativa.current = busca
    setAlvosAtuais(alvos)
    setEstado({ fase: 'buscando', feitos: 0, total: alvos.length })
    vigiar(busca)
    paraExtensao({ tipo: 'buscar-propostas-v2', idCompra, pedido: busca.pedido, itens: alvos, visivel })
    return true
  }, [idCompra, vigiar])

  const mostrarPortal = useCallback(() => {
    if (ativa.current) paraExtensao({ tipo: 'mostrar-portal', pedido: ativa.current.pedido, idCompra: ativa.current.idCompra })
  }, [])

  useEffect(() => {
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

  useEffect(() => {
    if (automatico && estado.fase === 'pronta' && idCompra && itens.length && tentouAutomatico.current !== idCompra && buscar()) tentouAutomatico.current = idCompra
  }, [automatico, estado.fase, idCompra, itens.length, buscar])

  return { estado, buscar, mostrarPortal, alvosAtuais }
}
