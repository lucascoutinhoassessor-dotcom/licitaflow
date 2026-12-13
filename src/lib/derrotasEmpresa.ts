import { supabase } from '@/lib/supabase'

/** Vitórias e derrotas da empresa nas propostas oficiais do Compras.gov (server/derrotas-empresa.js). */
export interface MesDerrotas { mes: string; itens: number; vitorias: number; derrotas: number; valorVencido: number; valorConcorrentes: number }
export interface RivalDerrotas { cnpj: string | null; nome: string; vezes: number; valor: number }
export interface Derrota {
  dia: string; controle: string; item: string; descricao: string; unidade: string; quantidade: number
  valorProposta: number; posicao: number; vencedor: { cnpj: string | null; nome: string }; valorVencedor: number
  uasg: string; diferenca: number | null
}
export interface DerrotasEmpresa {
  cnpj: string; de: string; ate: string
  estado: 'indisponivel' | 'sem_registros' | 'sem_registros_periodo' | 'identificadas'
  alcance?: { de: string; ate: string; atualizadoEm: string | null; mesesRivais: number }
  nome?: string
  totais?: { itens: number; vitorias: number; derrotas: number; valorVencido: number; valorConcorrentes: number }
  meses?: MesDerrotas[]; rivais?: RivalDerrotas[]; derrotas?: Derrota[]; derrotasGuardadas?: number
}
const ESTADOS = ['indisponivel', 'sem_registros', 'sem_registros_periodo', 'identificadas']

export async function consultarDerrotasEmpresa(org: string, cnpj: string, de: string, ate: string, signal?: AbortSignal): Promise<DerrotasEmpresa> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver vitórias e derrotas.')
  const qs = new URLSearchParams({ org, cnpj, de, ate, perfil: 'derrotas-v1' })
  const r = await fetch(`/api/resultados?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal, cache: 'no-store' })
  const b = await r.json().catch(() => null)
  if (!r.ok) throw new Error(typeof b?.error === 'string' ? b.error : 'Não foi possível consultar vitórias e derrotas agora.')
  if (b?.cnpj !== cnpj || b.de !== de || b.ate !== ate || !ESTADOS.includes(b.estado) ||
      (b.estado === 'identificadas' && (!Number.isSafeInteger(b.totais?.itens) || !Array.isArray(b.meses) || !Array.isArray(b.derrotas) || !Array.isArray(b.rivais)))) {
    throw new Error('Não foi possível consultar vitórias e derrotas agora.')
  }
  return b as DerrotasEmpresa
}

/** "2025-06" → "jun/25" */
export function nomeMesCurto(mes: string) {
  const [a, m] = mes.split('-').map(Number)
  return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][m - 1]}/${String(a).slice(2)}`
}

export function taxaVitoria(itens: number, vitorias: number) {
  return itens ? Math.round((vitorias / itens) * 1000) / 10 : null
}

/** Preenche os meses sem proposta entre o primeiro e o último, para o gráfico não pular meses. */
export function mesesSeguidos(meses: MesDerrotas[]): MesDerrotas[] {
  if (!meses.length) return []
  const mapa = new Map(meses.map((m) => [m.mes, m]))
  const saida: MesDerrotas[] = []
  let [a, m] = meses[0].mes.split('-').map(Number)
  const fim = meses[meses.length - 1].mes
  for (let n = 0; n < 240; n++) {
    const chave = `${a}-${String(m).padStart(2, '0')}`
    saida.push(mapa.get(chave) ?? { mes: chave, itens: 0, vitorias: 0, derrotas: 0, valorVencido: 0, valorConcorrentes: 0 })
    if (chave >= fim) break
    m = m === 12 ? 1 : m + 1; if (m === 1) a++
  }
  return saida
}

export function textoPosicao(p: number) {
  return p > 1 ? `${p}º lugar` : 'Sem classificação'
}
