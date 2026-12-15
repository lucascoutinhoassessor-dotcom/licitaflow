// Tríade do Sentinela: quem está lendo o Compras.gov.br agora (computador, celular Android) e o que dizer ao cliente.
// Os dados vêm da função pav_vigia do banco (migration 20261212120000).

export type SituacaoVigia = 'computador' | 'celular' | 'nenhum'
export interface AparelhoVigia { id: string; nome: string; tipo: 'computador' | 'android'; versao: string | null; sinal_em: string; vivo: boolean; logado: boolean; leitura_portal?: string | null; ultima_leitura_confirmada_em?: string | null }
export interface ResumoVigia {
  situacao: SituacaoVigia
  motivo: 'desligado' | 'sem_sinal' | 'sem_login' | 'sem_leitura' | null
  precisa: boolean
  eleito: { id: string; nome: string; tipo: 'computador' | 'android'; sinal_em: string; ultima_leitura_confirmada_em?: string | null } | null
  dispositivos: AparelhoVigia[]
}

/** App do celular: publicado pelo workflow "LicitaForce no celular" sempre no mesmo endereço. */
/** Download do app LicitaForce Sentinela (o vigia) pelo próprio domínio (vercel.json -> api/baixar-app). */
export const LINK_APP_ANDROID = '/baixar/sentinela.apk'
/** Download do app LicitaForce (o painel do site) pelo próprio domínio. */
export const LINK_APP_LICITAFORCE = '/baixar/licitaforce.apk'

export function textoSituacao(r: ResumoVigia): { cor: 'verde' | 'azul' | 'amarelo' | 'vermelho'; titulo: string; detalhe: string } {
  if (r.motivo === 'sem_leitura') return { cor: 'amarelo', titulo: 'Leitura do portal não confirmada', detalhe: 'O aparelho respondeu, mas o LicitaForce ainda não confirmou a leitura do Compras.gov.br. Confira o login e os pregões monitorados no Pregão ao Vivo ou no Sentinela.' }
  if (r.motivo === 'sem_login') return { cor: 'amarelo', titulo: 'Sem login no Compras.gov.br', detalhe: 'Há aparelho ligado, mas fora do portal. Entre no Compras.gov.br pelo Pregão ao Vivo ou pelo app do celular.' }
  if (!r.motivo && r.situacao === 'computador') return { cor: 'azul', titulo: 'Computador conectado ao vigia', detalhe: `O ${r.eleito?.nome ?? 'computador'} está conectado ao Compras.gov.br e selecionado para acompanhar. Consulte a última leitura confirmada no aplicativo.` }
  if (!r.motivo && r.situacao === 'celular') return { cor: 'azul', titulo: 'Celular conectado ao vigia', detalhe: `O celular ${r.eleito?.nome ?? ''} está selecionado para o acompanhamento. Consulte a última leitura confirmada deste aparelho abaixo.`.replace('  ', ' ') }
  if (!r.dispositivos.length) return { cor: r.precisa ? 'vermelho' : 'amarelo', titulo: 'Nenhum aparelho conectado', detalhe: 'Instale o Pregão ao Vivo no computador ou o app LicitaForce no Android para o Sentinela ler o chat dos seus pregões.' }
  return { cor: r.precisa ? 'vermelho' : 'amarelo', titulo: 'Ninguém vigiando agora', detalhe: 'Nenhum aparelho enviou sinal recente ao LicitaForce. Abra o Pregão ao Vivo ou o Sentinela no Android e confira a conexão.' }
}

export function estadoAparelho(a: AparelhoVigia, eleitoId: string | null | undefined, motivo?: ResumoVigia['motivo']): { texto: string; cor: 'verde' | 'azul' | 'amarelo' | 'neutro' } {
  if (a.vivo && a.leitura_portal === 'sem_leitura') return { texto: 'leitura não confirmada', cor: 'amarelo' }
  if (a.id === eleitoId) {
    if (motivo === 'sem_leitura') return { texto: 'leitura não confirmada', cor: 'amarelo' }
    const lidaEm = a.ultima_leitura_confirmada_em ? Date.parse(a.ultima_leitura_confirmada_em) : NaN
    return { texto: Number.isFinite(lidaEm) && lidaEm <= Date.now() ? 'selecionado para vigiar' : 'conectado, aguardando leitura', cor: 'azul' }
  }
  if (a.logado) return { texto: a.tipo === 'android' ? 'de reserva' : 'pronto', cor: 'azul' }
  if (a.vivo) return { texto: 'ligado, sem login no portal', cor: 'amarelo' }
  return { texto: 'sem sinal recente', cor: 'neutro' }
}
