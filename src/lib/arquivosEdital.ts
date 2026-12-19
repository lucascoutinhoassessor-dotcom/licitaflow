import { fetchPncp } from './pncpFetch'
// Arquivos publicados de um edital no PNCP (edital, termo de referência, ETP, anexos, atas...).
// A lista vem direto do PNCP (CORS liberado) e, se o navegador não alcançar a fonte, pelo repasse /pncp-arquivos do
// próprio domínio (Vercel e Vite), que aponta para o mesmo endpoint oficial. Os arquivos seguem a mesma ordem: em
// www.pncp.gov.br o PNCP entrega o arquivo com CORS válido; o repasse da Vercel (servidor nos EUA) falha em parte das
// conexões com o PNCP (ROUTER_EXTERNAL_TARGET_CONNECTION_ERROR, ~30 s), então fica como alternativa.

export interface ArquivoEdital {
  url: string; titulo: string; tipo: string; sequencial: number; publicadoEm: string | null
}
export type Formato = 'pdf' | 'zip' | 'word' | 'planilha' | 'imagem' | 'texto' | 'rar' | 'outro'
export interface ConteudoArquivo { bytes: Uint8Array; formato: Formato; mime: string }

const MAX_BYTES = 60 * 1024 * 1024
const TEMPO_LISTA_MS = 15_000
const TEMPO_ARQUIVO_MS = 90_000
/** Até o PNCP começar a responder no acesso direto; passado isso, tenta o repasse. */
const TEMPO_DIRETO_MS = 20_000

/**
 * Por que a fonte oficial não entregou: comunicação (rede, certificado, CORS, tempo esgotado), fonte indisponível
 * (5xx, 422 persistente), limite de consultas (429) ou resposta em formato inesperado. "Não publicado" não é erro:
 * vira lista vazia.
 */
export type CategoriaFalha = 'comunicacao' | 'indisponivel' | 'limite' | 'formato' | 'tamanho'
export class FalhaFonteOficial extends Error {
  constructor(readonly categoria: CategoriaFalha, mensagem: string, readonly status?: number) {
    super(mensagem)
    this.name = 'FalhaFonteOficial'
  }
}

const MENSAGEM_LISTA: Record<CategoriaFalha, string> = {
  comunicacao: 'Não conseguimos falar com o PNCP agora. Os documentos podem estar publicados: tente novamente ou abra a fonte oficial.',
  indisponivel: 'O PNCP está instável e não entregou a lista de documentos. Tente novamente em instantes ou abra a fonte oficial.',
  limite: 'O PNCP limitou as consultas por alguns instantes. Tente novamente em seguida ou abra a fonte oficial.',
  formato: 'O PNCP respondeu num formato inesperado. Tente novamente ou abra a fonte oficial.',
  tamanho: 'Arquivo grande demais para abrir aqui.',
}

/** Registro técnico para diagnóstico (sem dados de usuário). A interface mostra só a mensagem da categoria. */
export function registrarFalhaFonte(dados: { contratacao: string; fonte: string; endpoint: string; categoria: CategoriaFalha; status?: number; detalhe?: string }) {
  console.warn('[fonte-oficial]', JSON.stringify({ evento: 'documentos', ...dados }))
}

/** Ordem dos tipos na lista: o que o licitante lê primeiro vem antes. */
const ORDEM_TIPO = ['edital', 'termo de referencia', 'estudo tecnico', 'projeto basico', 'anexo', 'minuta', 'aviso', 'esclarecimento', 'impugna', 'ata', 'resultado', 'homologa', 'contrato']
const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export function pesoTipo(tipo: string) {
  const t = sem(tipo), i = ORDEM_TIPO.findIndex((o) => t.includes(o))
  return i < 0 ? ORDEM_TIPO.length : i
}

/** Título legível: o PNCP às vezes devolve o nome do arquivo com %20. */
export function tituloLegivel(titulo: string) {
  let t = titulo
  try { t = decodeURIComponent(titulo) } catch { /* fica como veio */ }
  return t.replace(/\+/g, ' ').replace(/\s+/g, ' ').trim() || 'Documento'
}

/** Link oficial de arquivo do PNCP, com ou sem "www" (o PNCP passou a devolver com "www" em 19/12/2026). */
const LINK_ARQUIVO = /^https:\/\/(?:www\.)?pncp\.gov\.br\/(pncp-api\/v1\/orgaos\/\d{14}\/compras\/\d{4}\/\d+\/arquivos\/\d+)$/
const DOMINIO_PNCP = /^https:\/\/(?:www\.)?pncp\.gov\.br\//

/**
 * Converte a resposta do PNCP na lista mostrada (só arquivos ativos com link do próprio PNCP; nada é inventado).
 * O link fica como o PNCP mandou: ele identifica o documento nas anotações do leitor de PDF.
 */
export function arquivosDaResposta(lista: unknown): ArquivoEdital[] {
  if (!Array.isArray(lista)) throw new FalhaFonteOficial('formato', MENSAGEM_LISTA.formato)
  return lista
    .filter((a) => a?.statusAtivo !== false && typeof a?.url === 'string' && DOMINIO_PNCP.test(a.url))
    .map((a) => ({ url: String(a.url), titulo: tituloLegivel(String(a.titulo ?? '')), tipo: String(a.tipoDocumentoNome ?? a.tipoDocumentoDescricao ?? 'Outros documentos'), sequencial: Number(a.sequencialDocumento) || 0, publicadoEm: a.dataPublicacaoPncp ?? null }))
    .sort((a, b) => pesoTipo(a.tipo) - pesoTipo(b.tipo) || a.sequencial - b.sequencial)
}

/** Sinal que cancela pelo chamador ou pelo tempo limite (sem depender de AbortSignal.any). */
function comTempo(signal: AbortSignal | undefined, ms: number) {
  const c = new AbortController()
  const relogio = setTimeout(() => c.abort(new DOMException('Tempo esgotado', 'TimeoutError')), ms)
  const repassar = () => c.abort(signal?.reason)
  if (signal?.aborted) repassar(); else signal?.addEventListener('abort', repassar, { once: true })
  return { signal: c.signal, pararRelogio: () => clearTimeout(relogio), liberar: () => { clearTimeout(relogio); signal?.removeEventListener('abort', repassar) } }
}

function categoriaDoStatus(status: number): CategoriaFalha {
  return status === 429 ? 'limite' : status >= 500 || status === 422 ? 'indisponivel' : 'formato'
}

type Tentativa = { fonte: string; endpoint: string; chamar: (signal: AbortSignal) => Promise<Response> }

/**
 * Lista os arquivos ativos do edital, na ordem de leitura (edital, TR, ETP, anexos...).
 * 1) PNCP direto do navegador; 2) o mesmo endpoint oficial pelo repasse do próprio domínio. Lista vazia = nada publicado.
 */
export async function listarArquivos(cnpj: string, ano: number | string, seq: number | string, signal?: AbortSignal, chamar: typeof fetch = fetch): Promise<ArquivoEdital[]> {
  const caminho = `orgaos/${encodeURIComponent(cnpj)}/compras/${encodeURIComponent(String(ano))}/${encodeURIComponent(String(seq))}/arquivos`
  const contratacao = `${cnpj}/${ano}/${seq}`
  const tentativas: Tentativa[] = [
    { fonte: 'pncp', endpoint: `/api/pncp/v1/${caminho}`, chamar: (s) => chamar === fetch ? fetchPncp(`https://www.pncp.gov.br/api/pncp/v1/${caminho}`, { signal: s }) : chamar(`https://www.pncp.gov.br/api/pncp/v1/${caminho}`, { signal: s }) },
    { fonte: 'repasse-pncp', endpoint: `/pncp-arquivos/${caminho}`, chamar: (s) => chamar(`/pncp-arquivos/${caminho}`, { signal: s }) },
  ]
  let falha: FalhaFonteOficial | null = null
  for (const t of tentativas) {
    signal?.throwIfAborted()
    const tempo = comTempo(signal, TEMPO_LISTA_MS)
    try {
      const r = await t.chamar(tempo.signal)
      if (r.status === 204 || r.status === 404) return []
      if (!r.ok) {
        falha = new FalhaFonteOficial(categoriaDoStatus(r.status), MENSAGEM_LISTA[categoriaDoStatus(r.status)], r.status)
        registrarFalhaFonte({ contratacao, fonte: t.fonte, endpoint: t.endpoint, categoria: falha.categoria, status: r.status })
        continue
      }
      const corpo = await r.json().catch(() => undefined)
      try { return arquivosDaResposta(corpo) } catch (e) {
        falha = e as FalhaFonteOficial
        registrarFalhaFonte({ contratacao, fonte: t.fonte, endpoint: t.endpoint, categoria: 'formato', status: r.status })
      }
    } catch (e) {
      if (signal?.aborted) throw e
      falha = new FalhaFonteOficial('comunicacao', MENSAGEM_LISTA.comunicacao)
      registrarFalhaFonte({ contratacao, fonte: t.fonte, endpoint: t.endpoint, categoria: 'comunicacao', detalhe: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })
    } finally { tempo.liberar() }
  }
  throw falha ?? new FalhaFonteOficial('comunicacao', MENSAGEM_LISTA.comunicacao)
}

/** Formato pelo conteúdo (a fonte manda tudo como application/octet-stream) e, na falta, pelo nome. */
export function detectarFormato(bytes: Uint8Array, nome = ''): Formato {
  const b = bytes
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf'
  if (b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21) return 'rar'
  if ((b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) || (b[0] === 0xff && b[1] === 0xd8)) return 'imagem'
  const n = sem(nome)
  if (b[0] === 0x50 && b[1] === 0x4b) {
    if (/\.docx$/.test(n)) return 'word'
    if (/\.xlsx$/.test(n)) return 'planilha'
    // DOCX/XLSX também são ZIP: olha o primeiro nome interno.
    const cabeca = new TextDecoder('latin1').decode(b.slice(0, 600))
    if (/word\//.test(cabeca)) return 'word'
    if (/xl\//.test(cabeca)) return 'planilha'
    return 'zip'
  }
  if (b[0] === 0xd0 && b[1] === 0xcf) return /\.xls$/.test(n) ? 'planilha' : 'word'
  if (/\.(txt|csv|xml|html?)$/.test(n)) return 'texto'
  if (/\.pdf$/.test(n)) return 'pdf'
  return 'outro'
}

export const MIME: Record<Formato, string> = {
  pdf: 'application/pdf', zip: 'application/zip', word: 'application/msword', planilha: 'application/vnd.ms-excel',
  imagem: 'image/*', texto: 'text/plain;charset=utf-8', rar: 'application/vnd.rar', outro: 'application/octet-stream',
}
export function mimeDe(formato: Formato, bytes: Uint8Array) {
  if (formato === 'imagem') return bytes[0] === 0x89 ? 'image/png' : 'image/jpeg'
  return MIME[formato]
}

/**
 * Endereço do arquivo pelo próprio domínio (rewrite /pncp-arquivos na Vercel e no Vite): quando entrega o arquivo,
 * o PNCP manda "Access-Control-Allow-Origin: *" duas vezes e o navegador bloqueia a leitura direta. Aceita o link
 * com ou sem "www".
 */
export function urlArquivoLocal(url: string) {
  const m = url.match(LINK_ARQUIVO)
  return m ? `/pncp-arquivos/${m[1].replace(/^pncp-api\/v1\//, '')}` : url
}

/**
 * Baixa o arquivo do PNCP pelo link oficial direto (www.pncp.gov.br); se não vier, pelo repasse do próprio domínio.
 * O PNCP às vezes responde 422 ("Erro ao tentar carregar arquivo") e acerta na tentativa seguinte: até 3 tentativas.
 */
export async function baixarArquivo(url: string, nome: string, signal?: AbortSignal, chamar: typeof fetch = fetch): Promise<ConteudoArquivo> {
  const local = urlArquivoLocal(url)
  const direto = local === url ? url : url.replace(/^https:\/\/pncp\.gov\.br\//, 'https://www.pncp.gov.br/')
  const enderecos = local === url ? [url] : [direto, local, local]
  let r: Response | null = null
  let categoria: CategoriaFalha = 'comunicacao'
  for (let tentativa = 0; tentativa < enderecos.length; tentativa++) {
    if (tentativa) await new Promise((ok) => setTimeout(ok, 700 * tentativa))
    signal?.throwIfAborted()
    const tempo = comTempo(signal, TEMPO_ARQUIVO_MS)
    // No acesso direto, se o PNCP nem começar a responder em 20 s, passa ao repasse (o corpo segue com o limite total).
    const semResposta = enderecos[tentativa] === direto && enderecos.length > 1 ? comTempo(tempo.signal, TEMPO_DIRETO_MS) : null
    try {
      r = await chamar(enderecos[tentativa], { signal: semResposta?.signal ?? tempo.signal })
    } catch (e) {
      if (signal?.aborted) throw e
      r = null; categoria = 'comunicacao'
      registrarFalhaFonte({ contratacao: url, fonte: enderecos[tentativa] === direto ? 'pncp' : 'repasse-pncp', endpoint: enderecos[tentativa], categoria, detalhe: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })
      tempo.liberar()
      continue
    } finally { semResposta?.pararRelogio() } // o limite total (tempo) continua valendo durante a leitura do corpo
    if (r.ok) { r = await lerComLimite(r, tempo); break }
    tempo.liberar()
    categoria = categoriaDoStatus(r.status)
    registrarFalhaFonte({ contratacao: url, fonte: enderecos[tentativa] === direto ? 'pncp' : 'repasse-pncp', endpoint: enderecos[tentativa], categoria, status: r.status })
    if (r.status !== 422 && r.status !== 429 && r.status < 500) break
  }
  if (!r?.ok) {
    if (r?.status === 404) throw new FalhaFonteOficial('indisponivel', 'O PNCP não encontrou este arquivo agora (pode ter sido substituído). Abra a fonte oficial para conferir.', 404)
    throw new FalhaFonteOficial(categoria, categoria === 'comunicacao'
      ? 'Não conseguimos baixar o arquivo do PNCP agora. Tente novamente ou abra na fonte oficial.'
      : categoria === 'limite' ? 'O PNCP limitou as consultas por alguns instantes. Tente novamente em seguida.'
      : 'O PNCP não entregou o arquivo agora. Tente novamente em instantes ou abra na fonte oficial.', r?.status)
  }
  const bytes = new Uint8Array(await r.arrayBuffer())
  const formato = detectarFormato(bytes, nome)
  return { bytes, formato, mime: mimeDe(formato, bytes) }
}

/** Lê o corpo respeitando o limite de 60 MB (o tempo limite continua valendo durante a leitura). */
async function lerComLimite(r: Response, tempo: { liberar: () => void }): Promise<Response> {
  try {
    if (Number(r.headers.get('content-length')) > MAX_BYTES) throw new FalhaFonteOficial('tamanho', 'Arquivo grande demais para abrir aqui (mais de 60 MB). Use “Abrir na fonte”.')
    const leitor = r.body?.getReader()
    const partes: Uint8Array[] = []; let total = 0
    if (leitor) {
      try {
        for (;;) {
          const { done, value } = await leitor.read()
          if (done) break
          total += value.length
          if (total > MAX_BYTES) { await leitor.cancel(); throw new FalhaFonteOficial('tamanho', 'Arquivo acima de 60 MB. Use “Abrir na fonte”.') }
          partes.push(value)
        }
      } finally { leitor.releaseLock() }
    } else {
      const b = new Uint8Array(await r.arrayBuffer())
      if (b.length > MAX_BYTES) throw new FalhaFonteOficial('tamanho', 'Arquivo acima de 60 MB. Use “Abrir na fonte”.')
      partes.push(b); total = b.length
    }
    const bytes = new Uint8Array(total); let offset = 0
    for (const parte of partes) { bytes.set(parte, offset); offset += parte.length }
    return new Response(bytes, { status: 200 })
  } finally { tempo.liberar() }
}

export interface ItemZip { nome: string; caminho: string; bytes: Uint8Array; formato: Formato }

/** Abre um ZIP no navegador e lista os arquivos (sem pastas e sem lixo do macOS). */
export async function abrirZip(bytes: Uint8Array): Promise<ItemZip[]> {
  const { unzipSync } = await import('fflate')
  let total=0,quantidade=0
  const arquivos = unzipSync(bytes,{filter:a=>{
    if(++quantidade>500||a.originalSize>60*1024*1024||(total+=a.originalSize)>100*1024*1024)throw Error('ZIP excede os limites de leitura: 500 arquivos, 60 MB por arquivo e 100 MB descompactados.')
    if(a.name.split(/[\\/]/).some(p=>p==='..')||a.name.startsWith('/')||/^[a-z]:/i.test(a.name))return false
    return true
  }})
  return Object.entries(arquivos)
    .filter(([caminho, b]) => b.length > 0 && !caminho.endsWith('/') && !/(^|\/)(__MACOSX|\.DS_Store)/.test(caminho))
    .map(([caminho, b]) => {
      // Nomes antigos vêm em CP437/latin1 e aparecem com "Ã§": tenta consertar.
      let nome = caminho.split('/').pop() || caminho
      try { if (/Ã|Â/.test(nome)) nome = decodeURIComponent(escape(nome)) } catch { /* mantém */ }
      return { nome, caminho, bytes: b, formato: detectarFormato(b, nome) }
    })
    .sort((a, b) => (a.formato === 'pdf' ? 0 : 1) - (b.formato === 'pdf' ? 0 : 1) || a.caminho.localeCompare(b.caminho, 'pt-BR'))
}

/** Nome para salvar com extensão coerente com o conteúdo. */
export function nomeParaSalvar(titulo: string, formato: Formato) {
  const ext: Partial<Record<Formato, string>> = { pdf: '.pdf', zip: '.zip', rar: '.rar', word: '.doc', planilha: '.xls', imagem: '.jpg', texto: '.txt' }
  const base = titulo.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) || 'arquivo'
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}${ext[formato] ?? ''}`
}
