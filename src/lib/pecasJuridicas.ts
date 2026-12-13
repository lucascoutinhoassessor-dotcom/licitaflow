// Busca nas peças jurídicas publicadas nos portais (no Turso, pela função /api/juridico?acao=buscar)
// e leitura do texto do PDF pela mesma função. Fonte e cobertura: docs/pecas-juridicas.md.
import { supabase } from './supabase'
import type { TipoPeca } from './juridico'

export interface ProcessoPeca {
  codigo: number; orgao: string; municipio: string | null; uf: string | null; modalidade: string | null
  numero: string | null; objeto: string; lei14133: boolean | null; sessao: string | null; url: string | null;portal?:string
}
export interface PecaPublicada {
  id: number; tipo: TipoPeca; papel: 'pedido' | 'resposta'; titulo: string; empresa: string | null; item: string | null
  arquivoUrl: string | null; trecho: string | null; data: string | null; processo: ProcessoPeca
}
export interface FiltrosPecas { busca: string; tipos: TipoPeca[]; uf: string; orgao: string; novaLei: boolean }
export interface ResultadoPecas { total: number; porTipo: Partial<Record<TipoPeca, number>>; data: PecaPublicada[] }
export interface StatusPecas { pecas: number; processos: number; desde: string | null; ate: string | null; ultimaColeta: string | null; diasPendentes: number; diasConcluidos: number;pecasFederais?:number }
export interface TextoPeca { texto: string | null; motivo?: string; paginas?: number; cortado?: boolean }

export const TAMANHO_PAGINA = 20
export const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')

/** Rótulo curto do papel da peça no cartão. */
export function rotuloPapel(p: Pick<PecaPublicada, 'tipo' | 'papel'>) {
  if (p.papel === 'pedido') return p.tipo === 'esclarecimento' ? 'Pergunta da empresa' : 'Peça da empresa'
  return p.tipo === 'esclarecimento' ? 'Resposta do órgão' : 'Decisão do órgão'
}

/** Normaliza os filtros antes de mandar ao banco (UF em maiúsculas, textos aparados). */
export function filtrosParaBanco(f: FiltrosPecas) {
  const busca = f.busca.trim()
  if (busca.length > 300) throw new Error('Use no máximo 300 caracteres nos termos da pesquisa.')
  if (!f.tipos.length) throw new Error('Marque ao menos um tipo de peça.')
  return { busca, tipos: f.tipos, uf: f.uf.trim().toUpperCase(), orgao: f.orgao.trim().slice(0, 120), novaLei: f.novaLei }
}

/** Chama a função /api/juridico com o login do cliente (as peças ficam no Turso desde 11/12/2026). */
async function chamarJuridico(acao: string, init: RequestInit = {}) {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para pesquisar as peças.')
  const r = await fetch(`/api/juridico?acao=${acao}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${data.session.access_token}` } })
  const corpo = await r.json().catch(() => null)
  return { r, corpo }
}

export async function pesquisarPecas(f: FiltrosPecas, pagina: number, signal?: AbortSignal): Promise<ResultadoPecas> {
  const filtros = filtrosParaBanco(f)
  let resposta: Awaited<ReturnType<typeof chamarJuridico>>
  try {
    resposta = await chamarJuridico('buscar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filtros, pagina }), signal })
  } catch (e) {
    if (signal?.aborted) throw signal.reason
    if (e instanceof Error && e.message.startsWith('Entre na sua conta')) throw e
    throw new Error('Não foi possível pesquisar as peças. Tente novamente.')
  }
  const { r, corpo: data } = resposta
  if (!r.ok) {
    const msg = String(data?.error ?? '')
    if (msg.includes('palavra-chave')) throw new Error('Informe uma palavra-chave para pesquisar.')
    if (msg.includes('tipo de peça')) throw new Error('Marque ao menos um tipo de peça.')
    if (r.status === 429) throw new Error(msg || 'Muitas pesquisas em pouco tempo. Aguarde um minuto.')
    if (r.status === 401) throw new Error('Entre na sua conta para pesquisar as peças.')
    throw new Error('Não foi possível pesquisar as peças. Tente novamente.')
  }
  if (!data || !Array.isArray(data.data) || typeof data.total !== 'number') throw new Error('A pesquisa retornou uma resposta inesperada.')
  return data as ResultadoPecas
}

export async function statusPecas(): Promise<StatusPecas | null> {
  const { r, corpo } = await chamarJuridico('status').catch(() => ({ r: null, corpo: null }))
  if (!r?.ok || !corpo) return null
  return corpo as StatusPecas
}

/** Texto do PDF da peça, lido na hora no portal (nada fica guardado). */
export async function lerPeca(url: string, signal?: AbortSignal): Promise<TextoPeca> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ler a peça.')
  const r = await fetch(`/api/juridico?${new URLSearchParams({ acao: 'ler', url })}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível abrir a peça agora.')
  return corpo as TextoPeca
}

export interface ArquivoPeca { blob: Blob; pdf: boolean }
const ARQUIVO_PCP = /^https:\/\/arquivos\.portaldecompraspublicas\.com\.br\/v1\/download\/[0-9a-f]{20,80}$/
const ARQUIVO_FEDERAL=/^https:\/\/www\.gov\.br\/(?:pf\/pt-br\/assuntos\/licitacoes|mcom\/pt-br\/acesso-a-informacao\/licitacoes-e-contratos-1)\/[^?#]+\.pdf(?:\/@@(?:display-file|download)\/file)?$/i

/**
 * Baixa o arquivo direto do portal (que libera CORS), sem passar pela Vercel, que limita respostas a 4,5 MB.
 * O portal manda "attachment"; refazer o arquivo como Blob com o tipo certo deixa o navegador mostrar o PDF na tela.
 */
export async function baixarArquivoPeca(url: string, signal?: AbortSignal): Promise<ArquivoPeca> {
  const federal=ARQUIVO_FEDERAL.test(url)
  if (!ARQUIVO_PCP.test(url)&&!federal) throw new Error('Arquivo inválido.')
  let destino=url,headers:HeadersInit|undefined
  if(federal){const {data}=await supabase.auth.getSession();if(!data.session)throw Error('Entre na sua conta para abrir o documento.');headers={Authorization:`Bearer ${data.session.access_token}`};destino=`/api/juridico?${new URLSearchParams({acao:'arquivo',url})}`}
  const r = await fetch(destino, { signal,headers }).catch(() => null)
  if (!r?.ok) throw new Error('O portal não entregou o arquivo agora. Tente “Abrir no portal”.')
  const bytes = new Uint8Array(await r.arrayBuffer())
  const pdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 // %PDF
  return { blob: new Blob([bytes], { type: pdf ? 'application/pdf' : r.headers.get('content-type') || 'application/octet-stream' }), pdf }
}

/** Nome legível para salvar: "Recurso - EMPRESA - Pregão 4-2026 - Varginha.pdf". */
export function nomeArquivoPeca(p: PecaPublicada, pdf = true) {
  const partes = [p.titulo.split(' · ')[0], p.empresa, [p.processo.modalidade, p.processo.numero].filter(Boolean).join(' '), p.processo.municipio ?? p.processo.orgao]
  const base = partes.filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120)
  return `${base || 'peca'}${pdf ? '.pdf' : ''}`
}

/** Texto que vai para a minuta ao usar uma peça como modelo: cabeçalho de referência + conteúdo. */
export function textoDoModelo(p: PecaPublicada, conteudo: string) {
  const ref = [p.processo.modalidade, p.processo.numero && `nº ${p.processo.numero}`, p.processo.orgao, p.processo.uf].filter(Boolean).join(' · ')
  return `[MODELO DE REFERÊNCIA: ${p.titulo}${p.empresa ? ` de ${p.empresa}` : ''} (${ref}). Troque os dados da outra empresa e do outro processo pelos seus antes de protocolar.]\n\n${conteudo.trim()}`
}
