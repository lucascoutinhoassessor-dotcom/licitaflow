// Checklist pronta de cada processo: tarefas e prazos típicos de um pregão eletrônico (Lei 14.133/2021),
// com as datas calculadas a partir da sessão pública. O usuário escolhe quais criar e pode ajustar antes.
import type { TipoPrazo } from './dominio'

export interface SugestaoTarefa {
  chave: string
  tipo: 'tarefa' | 'prazo'
  tipoPrazo?: TipoPrazo
  titulo: string
  descricao?: string
  /** ISO ou null quando não há como calcular (processo sem data de sessão). */
  quando: string | null
  /** Marcada para criar. */
  marcada: boolean
  origem: 'modelo' | 'ia'
}

interface Modelo {
  chave: string
  tipo: 'tarefa' | 'prazo'
  tipoPrazo?: TipoPrazo
  titulo: string
  descricao: string
  /** Dias em relação à sessão (negativo = antes). */
  dias: number
  /** Conta só dias úteis (seg–sex). */
  uteis?: boolean
  hora: number
}

export const CHECKLIST_PADRAO: Modelo[] = [
  { chave: 'ler-edital', tipo: 'tarefa', titulo: 'Ler o edital, o termo de referência e os anexos', descricao: 'Anotar exigências de habilitação, amostra, prazo de entrega, garantia e critério de julgamento.', dias: -8, hora: 9 },
  { chave: 'documentos', tipo: 'tarefa', titulo: 'Conferir certidões e documentos de habilitação', descricao: 'Ver a validade das certidões e separar atestados, balanço e declarações pedidas no edital.', dias: -6, hora: 9 },
  { chave: 'cotar', tipo: 'tarefa', titulo: 'Cotar os itens com fornecedores', descricao: 'Pedir preço, prazo e frete para calcular o custo de cada item.', dias: -6, hora: 14 },
  { chave: 'esclarecimento', tipo: 'prazo', tipoPrazo: 'esclarecimento', titulo: 'Último dia para pedir esclarecimento', descricao: 'Até 3 dias úteis antes da abertura (art. 164 da Lei 14.133/2021). Confira o prazo exato no edital.', dias: -3, uteis: true, hora: 18 },
  { chave: 'impugnacao', tipo: 'prazo', tipoPrazo: 'impugnacao', titulo: 'Último dia para impugnar o edital', descricao: 'Até 3 dias úteis antes da abertura (art. 164 da Lei 14.133/2021). Confira o prazo exato no edital.', dias: -3, uteis: true, hora: 18 },
  { chave: 'preco-limite', tipo: 'tarefa', titulo: 'Definir o preço-limite de cada item', descricao: 'Custo, impostos, frete e margem: o menor valor que ainda vale a pena ofertar na disputa.', dias: -2, uteis: true, hora: 10 },
  { chave: 'proposta', tipo: 'tarefa', titulo: 'Cadastrar a proposta e os anexos no portal', descricao: 'Enviar antes da abertura da sessão; depois dela não dá mais para incluir.', dias: -1, uteis: true, hora: 10 },
  { chave: 'sessao', tipo: 'prazo', tipoPrazo: 'sessao', titulo: 'Sessão pública (disputa de lances)', descricao: 'Entrar no portal alguns minutos antes, com o preço-limite em mãos.', dias: 0, hora: -1 },
  { chave: 'habilitacao', tipo: 'tarefa', titulo: 'Acompanhar o chat e enviar a proposta ajustada e a habilitação', descricao: 'O pregoeiro costuma dar poucas horas para enviar depois da convocação.', dias: 0, hora: -1 },
  { chave: 'resultado', tipo: 'tarefa', titulo: 'Conferir o resultado e decidir sobre recurso', descricao: 'A intenção de recurso é manifestada na sessão; as razões, em 3 dias úteis (art. 165).', dias: 3, uteis: true, hora: 17 },
]

/** Soma dias (corridos ou úteis) a uma data, mantendo o horário local. */
export function somarDias(base: Date, dias: number, uteis = false): Date {
  const d = new Date(base)
  if (!uteis) { d.setDate(d.getDate() + dias); return d }
  const passo = dias < 0 ? -1 : 1
  let falta = Math.abs(dias)
  while (falta > 0) {
    d.setDate(d.getDate() + passo)
    if (d.getDay() !== 0 && d.getDay() !== 6) falta--
  }
  return d
}

/**
 * Sugestões da checklist pronta para um processo. Datas que já passaram vêm desmarcadas; prazos sem data de
 * sessão não entram (prazo precisa de data); itens que já existem no processo (mesmo título) não se repetem.
 */
export function sugestoesPadrao(dataAbertura: string | null, existentes: string[] = [], agora = new Date()): SugestaoTarefa[] {
  const sessao = dataAbertura ? new Date(dataAbertura) : null
  const ja = new Set(existentes.map(normalizar))
  const lista: SugestaoTarefa[] = []
  for (const m of CHECKLIST_PADRAO) {
    if (ja.has(normalizar(m.titulo))) continue
    let quando: Date | null = null
    if (sessao && !Number.isNaN(sessao.getTime())) {
      quando = somarDias(sessao, m.dias, m.uteis)
      if (m.hora >= 0) quando.setHours(m.hora, 0, 0, 0)
    }
    if (m.tipo === 'prazo' && !quando) continue
    lista.push({
      chave: m.chave, tipo: m.tipo, tipoPrazo: m.tipoPrazo, titulo: m.titulo, descricao: m.descricao,
      quando: quando ? quando.toISOString() : null, marcada: !quando || quando.getTime() > agora.getTime(), origem: 'modelo',
    })
  }
  return lista
}

export const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Valor para <input type="datetime-local"> a partir de ISO (horário local). */
export function paraCampoData(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const z = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`
}

/** ISO a partir do valor de <input type="datetime-local">, ou null. */
export function doCampoData(v: string): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
