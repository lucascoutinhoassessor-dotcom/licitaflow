import { formatarDataHora } from './format'

export type CanalChatSentinela = {
  publico?: { estado?: string; ultima_leitura?: string; parcial?: boolean } | null
  conector?: { online: boolean; sinal_em: string; ultima_mensagem?: string | null; vigia?: boolean } | null
  /** Código da compra no Compras.gov.br (link de origem do PNCP), quando a disputa é lá. */
  compra?: string | null
  /** Última leitura do chat público pela extensão do Chrome. */
  extensao_lida_em?: string | null
}
type Selo = { titulo: string; descricao: string; cor: 'verde' | 'azul' | 'amarelo' }

const data = (valor?: string | null) => valor && Number.isFinite(Date.parse(valor)) ? formatarDataHora(valor) : null

/** O sinal do desktop e a leitura/recebimento de mensagens são evidências diferentes. */
export function estadoChatSentinela(canal?: CanalChatSentinela, agora = Date.now()): { publico: Selo; computador: Selo } {
  const p = canal?.publico, c = canal?.conector
  const leitura = data(p?.ultima_leitura), sinal = data(c?.sinal_em), mensagem = data(c?.ultima_mensagem)
  const consultaRecente = p?.estado === 'consultado' && !!leitura && Date.parse(p.ultima_leitura!) > agora - 5 * 60_000
  const publico: Selo = p?.estado === 'falha'
    ? { titulo: 'Consulta pública falhou', cor: 'amarelo', descricao: 'Confira no portal. A Sentinela manteve as informações anteriores.' }
    : consultaRecente
      ? { titulo: p.parcial ? 'Consulta pública parcial' : 'Chat público consultado', cor: p.parcial ? 'amarelo' : 'verde', descricao: `Última consulta à fonte pública: ${leitura}.` }
      : { titulo: 'Chat público sem consulta recente', cor: 'amarelo', descricao: leitura ? `Última consulta registrada: ${leitura}. Isso não confirma que não haja mensagens novas.` : 'A consulta ao edital não comprova leitura do chat. Confira a fonte oficial.' }
  const computador: Selo = c?.online && c.vigia && sinal
    ? { titulo: 'Consulta do Vigia registrada', cor: 'azul', descricao: `Última consulta registrada pelo Vigia: ${sinal}.${mensagem ? ` Última mensagem registrada: ${mensagem}.` : ''} O intervalo varia e a fonte pode retornar somente parte do chat.` }
    : c?.online
      ? { titulo: 'Programa com sinal', cor: 'azul', descricao: `${sinal ? `Último sinal do programa: ${sinal}. ` : ''}${mensagem ? `Última mensagem registrada: ${mensagem}. ` : ''}O sinal do programa não confirma que o chat foi lido.` }
      : { titulo: 'Sem leitura recente pelo programa', cor: 'amarelo', descricao: `${sinal ? `Último registro do programa: ${sinal}. ` : ''}Confira se ele continua aberto na bandeja e se o login no Compras.gov.br está ativo.` }
  return { publico, computador }
}
