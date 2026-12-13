import { supabase } from './supabase'

export const RECURSO_PARTICIPACOES_EMPRESA = 'recurso-analise-participacoes-empresa'

export interface ParticipacoesEmpresa {
  competitivas: number
  diretasSemDisputa: number
  outrasModalidades: number
  naoClassificadas: number
  consultadas: number
  homologacoesIdentificadas: number
  resultadosParciais: boolean
}

export async function consultarParticipacoesEmpresa(org: string, cnpj: string, de: string, ate: string, signal?: AbortSignal): Promise<ParticipacoesEmpresa> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para consultar as participações.')
  const qs = new URLSearchParams({ perfil: 'participacoes-v1', org, cnpj, de, ate })
  const r = await fetch(`/api/resultados?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal, cache: 'no-store' })
  const corpo = await r.json().catch(() => null)
  if (!r.ok || corpo?.cnpj !== cnpj || corpo?.de !== de || corpo?.ate !== ate ||
    !['competitivas','diretasSemDisputa','outrasModalidades','naoClassificadas','consultadas','homologacoesIdentificadas'].every(k => Number.isSafeInteger(corpo[k]) && corpo[k] >= 0) ||
    corpo.consultadas > corpo.homologacoesIdentificadas ||
    corpo.competitivas + corpo.diretasSemDisputa + corpo.outrasModalidades + corpo.naoClassificadas !== corpo.consultadas ||
    typeof corpo.resultadosParciais !== 'boolean') {
    throw new Error(corpo?.error ?? 'Não foi possível conferir as participações agora.')
  }
  return corpo as ParticipacoesEmpresa
}

type DatasHistorico = { de: string; ate: string }
type ContagensHistorico = {
  compras: number; comprasMarcadasVencedor: number; itens: number; itensMarcadosVencedor: number
  itensNaoMarcadosVencedor: number; itensConflitantes: number; semItem: number
}
export interface HistoricoParticipacoes extends DatasHistorico {
  cnpj: string; alcance: DatasHistorico; meses: (DatasHistorico & { mes: string })[]
  estado: 'fora_cobertura' | 'sem_registros' | 'identificadas'
  contagens: ContagensHistorico | null
}
export async function consultarHistoricoParticipacoes(org: string, cnpj: string, de: string, ate: string, signal?: AbortSignal): Promise<HistoricoParticipacoes> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver o histórico.')
  const qs = new URLSearchParams({ org, cnpj, de, ate, perfil: 'participacoes-historico-v1' })
  const r = await fetch(`/api/resultados?${qs}`, {headers:{Authorization:`Bearer ${data.session.access_token}`}, signal, cache:'no-store'})
  const b = await r.json().catch(() => null)
  const dia = (v: unknown) => typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v)
  if (!r.ok || b?.cnpj !== cnpj || b.de !== de || b.ate !== ate ||
    !dia(b.alcance?.de) || !dia(b.alcance?.ate) || !Array.isArray(b.meses) ||
    !['fora_cobertura','sem_registros','identificadas'].includes(b.estado) ||
    (b.estado==='identificadas' && (!Number.isSafeInteger(b.contagens?.compras) ||
      !Number.isSafeInteger(b.contagens?.itensNaoMarcadosVencedor)))) throw new Error('Não foi possível consultar o histórico agora.')
  return b as HistoricoParticipacoes
}
