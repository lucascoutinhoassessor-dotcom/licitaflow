import { supabase } from '@/lib/supabase'

export type SituacaoCarga = 'ok' | 'aguardando' | 'disparada' | 'atrasada' | 'sem_acesso'
export type CargaVigiada = {
  carga: 'mercado' | 'derrotas' | 'github'; situacao: SituacaoCarga; detalhe: string | null
  esperado_em: string | null; ultima_ok_em: string | null; disparada_em: string | null; conferido_em: string
}
export type AvisoVigia = { titulo: string; texto: string; status: string; criado_em: string; lido: boolean }
export type EstadoVigia = { cargas: CargaVigiada[]; agenda: boolean; nao_lidos: number; avisos: AvisoVigia[] }

export const CHAVE_VIGIA = ['master-vigia-cargas']
export const NOME_CARGA: Record<CargaVigiada['carga'], string> = {
  mercado: 'Análise de mercado (carga diária, 06:23)',
  derrotas: 'Análise de empresas (derrotas, domingo 15:17)',
  github: 'Acesso ao GitHub',
}
export const ROTULO_SITUACAO: Record<SituacaoCarga, string> = {
  ok: 'Em dia', aguardando: 'Aguardando', disparada: 'Disparada pelo vigia', atrasada: 'Atrasada', sem_acesso: 'Sem acesso',
}
export const problema = (s: SituacaoCarga) => s === 'atrasada' || s === 'sem_acesso'

/** O vigia roda de hora em hora: sem conferência há mais de 3 h, a própria rotina parou. */
export function vigiaParado(e: EstadoVigia, agora = Date.now()) {
  if (!e.agenda) return true
  const ultima = Math.max(0, ...e.cargas.map(c => Date.parse(c.conferido_em) || 0))
  return !ultima || agora - ultima > 3 * 3600_000
}

export async function lerVigia(): Promise<EstadoVigia> {
  const { data, error } = await supabase.rpc('admin_vigia_cargas')
  if (error || !Array.isArray(data?.cargas)) throw new Error('Não foi possível consultar o vigia das cargas.')
  return { cargas: data.cargas, agenda: !!data.agenda, nao_lidos: Number(data.nao_lidos) || 0, avisos: Array.isArray(data.avisos) ? data.avisos : [] }
}

export async function marcarVigiaLido() {
  const { error } = await supabase.rpc('admin_vigia_ler')
  if (error) throw new Error('Não foi possível marcar os avisos como lidos.')
}
