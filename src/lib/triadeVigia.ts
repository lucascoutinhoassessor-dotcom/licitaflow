// Tríade do Sentinela: quem está lendo o Compras.gov.br agora (computador, celular Android) e o que dizer ao cliente.
// Os dados vêm da função pav_vigia do banco (migration 20261212120000).

export type SituacaoVigia = 'computador' | 'celular' | 'nenhum'
export interface AparelhoVigia { id: string; nome: string; tipo: 'computador' | 'android'; versao: string | null; sinal_em: string; vivo: boolean; logado: boolean; leitura?: 'sem_login' | 'sem_leitura' | 'sem_falha_confirmada' | null; leitura_confirmada_em?: string | null }
/**
 * Estado da conexão calculado pelo servidor (migration 20261220120000), sem depender do aparelho conseguir avisar:
 * CONNECTED (lendo), DEGRADED (logado, leituras falhando), AUTH_REQUIRED (portal pede login/validação),
 * DEVICE_OFFLINE (nenhum sinal há 3 min) e DISCONNECTED (nenhum aparelho conectado).
 */
export type EstadoVigia = 'CONNECTED' | 'DEGRADED' | 'AUTH_REQUIRED' | 'DEVICE_OFFLINE' | 'DISCONNECTED'
export interface ResumoVigia {
  situacao: SituacaoVigia
  motivo: 'desligado' | 'sem_login' | null
  precisa: boolean
  eleito: { id: string; nome: string; tipo: 'computador' | 'android'; sinal_em: string } | null
  dispositivos: AparelhoVigia[]
  /** Ausentes enquanto a migration 20261220120000 não estiver no banco. */
  estado?: EstadoVigia
  motivo_detalhe?: string | null
  desde?: string | null
  ultimo_sinal_em?: string | null
  conferido_em?: string
}

/** O que fazer em cada estado (o texto do botão e a explicação curta). */
export function acaoDoEstado(estado: EstadoVigia | undefined): { botao: string; texto: string } | null {
  if (estado === 'AUTH_REQUIRED') return { botao: 'Validar conexão', texto: 'Abra o LicitaForce Sentinela no celular (ou o Pregão ao Vivo no computador) e toque em "Entrar no Compras.gov.br". O login e a validação são feitos por você, na tela oficial do gov.br; o vigia retoma sozinho em seguida.' }
  if (estado === 'DEGRADED') return { botao: 'Validar conexão', texto: 'Abra o Sentinela ou o Pregão ao Vivo e confira a tela do portal. Se ele pedir login, entre de novo; o vigia retoma sozinho.' }
  if (estado === 'DEVICE_OFFLINE') return { botao: 'Ver como reconectar', texto: 'Confira se o computador ou o celular está ligado, com internet e com o app aberto. No Android, conclua "Configurar o celular" (bateria sem restrição e notificações).' }
  return null
}

/** App do celular: publicado pelo workflow "LicitaForce no celular" sempre no mesmo endereço. */
/** Download do app LicitaForce Sentinela (o vigia) pelo próprio domínio (vercel.json -> api/baixar-app). */
export const LINK_APP_ANDROID = '/baixar/sentinela.apk'
/** Download do app LicitaForce (o painel do site) pelo próprio domínio. */
export const LINK_APP_LICITAFORCE = '/baixar/licitaforce.apk'

export function textoSituacao(r: ResumoVigia): { cor: 'verde' | 'azul' | 'amarelo' | 'vermelho'; titulo: string; detalhe: string } {
  if (r.situacao === 'computador') return { cor: 'verde', titulo: 'Computador vigiando', detalhe: `O ${r.eleito?.nome ?? 'computador'} está lendo o chat, o quadro informativo e os itens no Compras.gov.br.` }
  if (r.situacao === 'celular') return { cor: 'azul', titulo: 'Celular vigiando', detalhe: `Nenhum computador está lendo agora; o celular ${r.eleito?.nome ?? ''} assumiu o acompanhamento.`.replace('  ', ' ') }
  if (r.estado === 'DEGRADED') return { cor: 'amarelo', titulo: 'Conexão instável com o portal', detalhe: r.motivo_detalhe ?? 'O aparelho está no Compras.gov.br, mas as leituras não estão sendo confirmadas.' }
  if (r.motivo === 'sem_login') return { cor: 'amarelo', titulo: 'Sem login no Compras.gov.br', detalhe: 'Há aparelho ligado, mas fora do portal. Entre no Compras.gov.br pelo Pregão ao Vivo ou pelo app do celular.' }
  if (!r.dispositivos.length) return { cor: r.precisa ? 'vermelho' : 'amarelo', titulo: 'Nenhum aparelho conectado', detalhe: 'Instale o Pregão ao Vivo no computador ou o app LicitaForce no Android para o Sentinela ler o chat dos seus pregões.' }
  return { cor: r.precisa ? 'vermelho' : 'amarelo', titulo: 'Ninguém vigiando agora', detalhe: 'Nenhum aparelho enviou sinal recente ao LicitaForce. Abra o Pregão ao Vivo ou o Sentinela no Android e confira a conexão.' }
}

export function estadoAparelho(a: AparelhoVigia, eleitoId: string | null | undefined): { texto: string; cor: 'verde' | 'azul' | 'amarelo' | 'neutro' } {
  if (a.id === eleitoId) return { texto: 'lendo agora', cor: 'verde' }
  if (a.logado) return { texto: a.tipo === 'android' ? 'de reserva' : 'pronto', cor: 'azul' }
  if (a.vivo) return { texto: 'ligado, sem login no portal', cor: 'amarelo' }
  return { texto: 'sem sinal recente', cor: 'neutro' }
}
