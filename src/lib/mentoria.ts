import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { CompraPNCP } from '@/lib/pncp'

export type TipoAviso = 'oportunidade' | 'dica' | 'meta' | 'mensagem'
export const TIPOS_AVISO: { id: TipoAviso; rotulo: string; ajuda: string }[] = [
  { id: 'oportunidade', rotulo: 'Oportunidade', ajuda: 'Um edital para os mentorados olharem. Mais fácil: abra o edital em Oportunidades e use "Enviar aos mentorados".' },
  { id: 'dica', rotulo: 'Dica', ajuda: 'Orientação prática: documento, estratégia de lance, cuidado com prazo.' },
  { id: 'meta', rotulo: 'Meta', ajuda: 'Um desafio para a semana ou o mês: propostas enviadas, processos novos.' },
  { id: 'mensagem', rotulo: 'Mensagem', ajuda: 'Recado geral: encontro, aviso, parabéns.' },
]
export const rotuloTipo = (t: string) => TIPOS_AVISO.find((x) => x.id === t)?.rotulo ?? 'Aviso'

export interface DadosOportunidade { orgao?: string; uf?: string; cidade?: string; valor?: number | null; abertura?: string | null; modalidade?: string }
export interface AvisoMentoria {
  id: string; tipo: TipoAviso; titulo: string; texto: string; link: string; pncp_controle: string | null
  dados: DadosOportunidade; criado_em: string; entregues?: number; lidos?: number; notificacao?: string | null
}
export interface Metricas {
  org_id: string; nome: string; entrou_em: string; avisos: number; lidos: number; oportunidades: number; aproveitadas: number
  processos: number; em_andamento: number; ganhos: number; perdidos: number; valor_ganho: number; ultimo_acesso: string | null
}
export interface GrupoMentor { id: string; nome: string; descricao: string; ativo: boolean; criado_em: string; mentor: string; membros: Metricas[]; avisos: AvisoMentoria[] }
export interface GrupoMentorado {
  id: string; nome: string; descricao: string; mentor: string; entrou_em: string
  eu: Omit<Metricas, 'org_id' | 'nome'> | null
  media: { participantes: number; processos: number; ganhos: number; aproveitadas: number; valor_ganho: number } | null
  avisos: AvisoMentoria[]
}

/** Quem pode mandar avisos: o master e os mentores cadastrados. Falha (migração ainda não aplicada) = não é mentor. */
export function useEhMentor() {
  return useQuery({
    queryKey: ['mentoria-eh-mentor'], staleTime: 300_000, retry: false,
    queryFn: async () => { const { data, error } = await supabase.rpc('is_mentor'); return !error && data === true },
  })
}

export function usePainelMentoria(ativo = true) {
  return useQuery({
    queryKey: ['mentoria-painel'], enabled: ativo,
    queryFn: async () => { const { data, error } = await supabase.rpc('mentoria_painel'); if (error) throw error; return (data ?? []) as GrupoMentor[] },
  })
}

export function useMinhaMentoria(org: string | undefined) {
  return useQuery({
    queryKey: ['mentoria-minha', org], enabled: !!org, staleTime: 60_000, retry: 1,
    queryFn: async () => { const { data, error } = await supabase.rpc('mentoria_minha', { p_org: org! }); if (error) throw error; return (data ?? []) as GrupoMentorado[] },
  })
}

export interface NovoAviso { grupo: string; tipo: TipoAviso; titulo: string; texto: string; link?: string; pncp?: string | null; dados?: DadosOportunidade }

/** Grava o aviso (entra no sino de cada empresa do grupo) e pede o push para os celulares/computadores. */
export async function enviarAviso(a: NovoAviso) {
  const { data, error } = await supabase.rpc('mentoria_enviar', {
    p_grupo: a.grupo, p_tipo: a.tipo, p_titulo: a.titulo.trim(), p_texto: a.texto.trim(), p_link: a.link?.trim() ?? '', p_pncp: a.pncp ?? null, p_dados: a.dados ?? {},
  })
  if (error) throw error
  const r = data as { aviso: string; organizacoes: number }
  const { data: s } = await supabase.auth.getSession()
  // O push é um extra: se falhar, o aviso já está no sino de todos.
  await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token}` }, body: JSON.stringify({ acao: 'mentoria', aviso: r.aviso }) }).catch(() => undefined)
  return r
}

export const rotaOportunidade = (controle: string) => {
  const m = controle.match(/^(\d{14})-\d-0*(\d+)\/(\d{4})$/)
  return m ? `/app/oportunidades/${m[1]}/${m[3]}/${m[2]}` : null
}

/** Aviso pronto a partir de um edital do PNCP: título curto, resumo e dados para o cartão do mentorado. */
export function avisoDaCompra(c: CompraPNCP) {
  const objeto = c.objetoCompra.replace(/\s+/g, ' ').trim()
  const titulo = `${c.modalidadeNome}: ${objeto}`.slice(0, 157) + (c.modalidadeNome.length + objeto.length + 2 > 157 ? '…' : '')
  const dados: DadosOportunidade = {
    orgao: c.orgaoEntidade.razaoSocial, uf: c.unidadeOrgao?.ufSigla, cidade: c.unidadeOrgao?.municipioNome,
    valor: c.valorTotalEstimado ?? null, abertura: c.dataEncerramentoProposta ?? null, modalidade: c.modalidadeNome,
  }
  return { titulo, dados, pncp: c.numeroControlePNCP, link: rotaOportunidade(c.numeroControlePNCP) ?? '' }
}

/** Taxa de vitória (ganhos ÷ disputas encerradas) em %, ou null sem disputas encerradas. */
export const taxaVitoria = (m: Pick<Metricas, 'ganhos' | 'perdidos'>) => (m.ganhos + m.perdidos ? Math.round((m.ganhos / (m.ganhos + m.perdidos)) * 100) : null)
export const taxaLeitura = (m: Pick<Metricas, 'avisos' | 'lidos'>) => (m.avisos ? Math.round((m.lidos / m.avisos) * 100) : null)

/** Sinal para o mentor: quem precisa de atenção (sem acesso há 7 dias ou lendo menos da metade dos avisos). */
export function precisaAtencao(m: Metricas, agora = Date.now()) {
  const semAcesso = !m.ultimo_acesso || agora - Date.parse(m.ultimo_acesso) > 7 * 86400_000
  const leitura = taxaLeitura(m)
  return semAcesso || (leitura !== null && m.avisos >= 2 && leitura < 50)
}
