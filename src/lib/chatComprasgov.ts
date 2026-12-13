// Mensagens do chat público do Compras.gov.br lidas pela extensão do Chrome → eventos do Pregão ao Vivo.
// As regras são as mesmas do programa do Windows (desktop/src/conectores/comprasgov.cjs e comum.cjs), inclusive a
// impressão digital: a mesma mensagem lida pelo programa e pela extensão é gravada uma vez só.

/** Mensagem como a extensão entrega (campos crus do portal). */
export interface MensagemChatPortal { texto: string; data?: string | number | null; autor?: string | null; item?: string | null }
export interface EmpresaCitada { cnpj?: string | null; razao_social?: string | null; nome_fantasia?: string | null }
export interface EventoChat {
  tipo: 'mensagem' | 'convocacao' | 'situacao'; item: string | null; autor: string; texto: string
  prazo: string | null; quando: string; cita_cliente: boolean; impressao: string
}

const semAcento = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
const normalizar = (s: unknown) => semAcento(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const limpar = (s: unknown, max = 4000) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

function dataBrasilia(ano: number, mes: number, dia: number, hora = 0, min = 0, seg = 0) {
  const p = (n: number, t = 2) => String(n).padStart(t, '0')
  const d = new Date(`${p(ano, 4)}-${p(mes)}-${p(dia)}T${p(hora)}:${p(min)}:${p(seg)}-03:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** "2026-11-27T14:30:00", "27/11/2026 14:30:05" ou milissegundos. Sem fuso = Brasília. */
export function lerData(v: unknown): Date | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') return new Date(v > 1e12 ? v : v * 1000)
  const s = String(v).trim()
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T,às]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return dataBrasilia(+m[3], +m[2], +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (m && !/(Z|[+-]\d{2}:?\d{2})$/.test(s)) return dataBrasilia(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

function partesBrasilia(d: Date) {
  const b = new Date(d.getTime() - 3 * 3600e3)
  return { ano: b.getUTCFullYear(), mes: b.getUTCMonth() + 1, dia: b.getUTCDate() }
}

const NUMEROS: Record<string, number> = { uma: 1, um: 1, duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, oito: 8, doze: 12, vinte: 20, trinta: 30, quarenta: 40 }

/** Prazo citado: "até as 14:30 do dia 28/11/2026", "até 28/11 às 10h", "no prazo de 2 (duas) horas". */
export function extrairPrazo(texto: string, base: Date): Date | null {
  const t = semAcento(texto).toLowerCase()
  const ref = !Number.isNaN(base.getTime()) ? base : new Date()
  const hoje = partesBrasilia(ref)
  let m = t.match(/ate\s+(?:o\s+dia\s+|dia\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*(?:,|as|a partir das|ate as|-)?\s*(\d{1,2})(?:[:h](\d{2}))?\s*h?/)
  if (m) {
    const ano = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : hoje.ano
    return dataBrasilia(ano, +m[2], +m[1], +m[4], +(m[5] ?? 0))
  }
  m = t.match(/ate\s+(?:as|a)\s+(\d{1,2})(?:[:h](\d{2}))?\s*h?(?:min)?(?:\s*(?:do dia|de|em|no dia)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?)?/)
  if (m) {
    if (m[3]) {
      const ano = m[5] ? (m[5].length === 2 ? 2000 + +m[5] : +m[5]) : hoje.ano
      return dataBrasilia(ano, +m[4], +m[3], +m[1], +(m[2] ?? 0))
    }
    let d = dataBrasilia(hoje.ano, hoje.mes, hoje.dia, +m[1], +(m[2] ?? 0))
    if (d && d < ref) d = new Date(d.getTime() + 24 * 3600e3)
    return d
  }
  m = t.match(/(?:prazo\s+(?:maximo\s+)?de|em\s+ate|dentro\s+de)\s+(\d{1,3}|[a-z]+)\s*(?:\([a-z ]+\)\s*)?(horas?|minutos?|min)\b/)
  if (m) {
    const n = /^\d+$/.test(m[1]) ? +m[1] : NUMEROS[m[1]]
    if (n) return new Date(ref.getTime() + n * (m[2].startsWith('h') ? 3600e3 : 60e3))
  }
  return null
}

const SUFIXOS = /(\s+(ltda|me|epp|eireli|s a|sa|s s|limitada|mei))+$/

/** A mensagem cita uma das empresas do cliente (CNPJ ou nome)? */
export function citaCliente(texto: string, empresas: EmpresaCitada[] = []) {
  const n = ' ' + normalizar(texto) + ' '
  const digitos = String(texto ?? '').replace(/\D/g, '')
  return empresas.some((e) => {
    if (e.cnpj && digitos.includes(e.cnpj)) return true
    return [e.razao_social, e.nome_fantasia].some((nome) => {
      const chave = normalizar(nome).replace(SUFIXOS, '').trim()
      return chave.length >= 4 && n.includes(' ' + chave + ' ')
    })
  })
}

const PREGOEIRO = /pregoeir|agente de contrata|comiss[aã]o|governo|[oó]rg[aã]o|administra|presidente/i
const SISTEMA = /sistema|autom[aá]tic/i
const CONVOCACAO = /convoc|anex(ar|o)|envi(e|ar|o)\s+(a\s+|o\s+|os\s+|as\s+)?(nova\s+)?(proposta|documenta|planilha|amostra|catalogo|cat[aá]logo|declara)|proposta\s+(ajustada|atualizada|readequada|adequada)|prazo\s+(de|para)\s+envio/i
const SUSPENSAO = /suspens|reabert|retomad|reinici/i

function autorDe(a?: string | null) {
  if (a && PREGOEIRO.test(a)) return 'Pregoeiro'
  if (a && SISTEMA.test(a)) return 'Sistema'
  if (a && /fornecedor|licitante|participante/i.test(a)) return 'Fornecedor'
  return a ? limpar(a, 80) : 'Portal'
}

async function sha1(texto: string) {
  const bytes = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(texto))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
const impressao = (...partes: unknown[]) => sha1(partes.map((p) => String(p ?? '')).join('|'))

/**
 * Mensagens da extensão → eventos de pav_eventos. Conversa entre licitantes fica de fora, a não ser que cite a
 * empresa do cliente. `itemDaUrl` é o item do endereço do chat (chat por item), quando houver.
 */
export async function eventosDoChat(mensagens: MensagemChatPortal[], { empresas = [], agora = new Date(), itemDaUrl = null }: { empresas?: EmpresaCitada[]; agora?: Date; itemDaUrl?: string | null } = {}): Promise<EventoChat[]> {
  const saida: EventoChat[] = []
  const vistos = new Set<string>()
  for (const m of mensagens) {
    if (!m || typeof m.texto !== 'string' || m.texto.trim().length < 2) continue
    const texto = limpar(m.texto)
    const quando = lerData(m.data) ?? agora
    const item = m.item ?? itemDaUrl ?? null
    const autor = autorDe(m.autor)
    const cita = citaCliente(texto, empresas)
    if (autor === 'Fornecedor' && !cita) continue
    const convocacao = autor !== 'Fornecedor' && CONVOCACAO.test(texto)
    const tipo = convocacao ? 'convocacao' : SUSPENSAO.test(texto) && autor !== 'Fornecedor' ? 'situacao' : 'mensagem'
    const prazo = convocacao ? extrairPrazo(texto, quando) : null
    const ev: EventoChat = {
      tipo, item: item ? String(item).slice(0, 20) : null, autor, texto,
      prazo: prazo ? prazo.toISOString() : null, quando: quando.toISOString(), cita_cliente: cita,
      impressao: await impressao('msg', item ?? undefined, texto, quando.toISOString()),
    }
    if (vistos.has(ev.impressao)) continue
    vistos.add(ev.impressao)
    saida.push(ev)
  }
  return saida
}
