// Lógica do vigia no celular Android (sem tela e sem rede): escolhe o que ler no Compras.gov.br e transforma as
// respostas do portal em eventos do LicitaForce. Usa os MESMOS módulos do Pregão ao Vivo (desktop/src), então a
// impressão de cada mensagem, informativo ou mudança de item é idêntica à do computador: se os dois lerem a mesma
// coisa, o banco grava uma vez só e o cliente recebe um aviso só.
import vigiaChat from '../../desktop/src/vigiaChat.cjs'
import vigiaQuadro from '../../desktop/src/vigiaQuadro.cjs'
import vigiaItens from '../../desktop/src/vigiaItens.cjs'
import comprasgov from '../../desktop/src/conectores/comprasgov.cjs'
import tokenPortal from '../../desktop/src/tokenPortal.cjs'

export const ORIGEM = 'https://cnetmobile.estaleiro.serpro.gov.br'
/** Tela do portal onde o fornecedor entra (gov.br) e que fica aberta, escondida, para o vigia. */
export const PORTAL = ORIGEM + '/comprasnet-web/seguro/fornecedor/compras'
/** O portal guarda o token da sessão do fornecedor nesta chave (o mesmo que o computador confere). */
export const CODIGO_LOGADO = "(function(){try{return !!sessionStorage.getItem('accessToken')}catch(e){return false}})()"

const MIN = 60_000
/** Chat de cada compra: no máximo a cada 3 minutos (com falhas seguidas, espaça até 1 hora). */
export const INTERVALO_CHAT = 3 * MIN
/** Compras lidas por ciclo (o ciclo roda a cada minuto). */
export const POR_CICLO = 3

const CHAVE = /^\d{17}$/

/**
 * Compra de dois anos atrás ou mais (o ano são os 4 últimos dígitos da chave): o portal deixa dispensas antigas para
 * sempre em "seleção de fornecedores" e o chat delas não responde como chat. O computador já as tira do rodízio
 * (intervaloDe, 180 dias); o celular não tem as datas, então usa o ano da compra.
 */
export function antigaDemais(chave, agora = new Date()) {
  const ano = Number(String(chave).slice(-4))
  return ano > 2000 && ano <= agora.getFullYear() - 2
}

/** Sem nenhuma leitura confirmada há mais de 10 minutos: só então o aparelho deixa de valer como vigia. */
export const TOLERANCIA_LEITURA = 10 * MIN
export function leituraVencida(ultimaISO, agora = Date.now()) {
  const t = Date.parse(ultimaISO ?? '')
  return Number.isNaN(t) || agora - t > TOLERANCIA_LEITURA
}

/**
 * Compras do Compras.gov.br a vigiar: as dos processos monitorados pelo Sentinela (canais) e as sessões do
 * Pregão ao Vivo/vigia. Sessão pausada ou encerrada pelo cliente fica de fora.
 */
export function alvosDe(canais, sessoes, agora = new Date()) {
  const mapa = new Map()
  for (const c of Object.values(canais ?? {})) {
    if (CHAVE.test(String(c?.compra ?? ''))) mapa.set(c.compra, { chave: c.compra, titulo: null, itens: [] })
  }
  for (const s of sessoes ?? []) {
    if (s?.portal !== 'comprasgov' || !CHAVE.test(String(s.chave ?? ''))) continue
    if (s.situacao !== 'vigia' && s.situacao !== 'acompanhando') { mapa.delete(s.chave); continue }
    const a = mapa.get(s.chave) ?? { chave: s.chave, titulo: null, itens: [] }
    mapa.set(s.chave, { ...a, titulo: s.titulo ?? a.titulo, itens: vigiaItens.itensValidos(s.itens_monitorados) })
  }
  return [...mapa.values()].filter((a) => !antigaDemais(a.chave, agora))
}

/** Compras cuja leitura do chat venceu, as mais atrasadas primeiro. */
export function devidosDe(alvos, estado, agora = new Date(), max = POR_CICLO) {
  const t = agora.getTime()
  return alvos
    .map((a) => {
      const e = estado?.[a.chave] ?? {}
      const espera = e.falhas ? Math.min(60 * MIN, INTERVALO_CHAT * 2 ** Math.min(e.falhas, 5)) : INTERVALO_CHAT
      const vence = (e.lidoEm ?? 0) + espera
      return t >= vence ? { a, atraso: t - vence } : null
    })
    .filter(Boolean)
    .sort((x, y) => y.atraso - x.atraso)
    .slice(0, max)
    .map((x) => x.a)
}

/**
 * O portal respondeu 429 (consultas demais): vale para o aparelho todo, não para uma compra. A leitura inteira para
 * por 5, 10, 20 e no máximo 30 minutos (ou o tempo que o próprio portal pedir, até 1 hora). Insistir só renova o bloqueio.
 */
export const portalLimitou = (r) => (Array.isArray(r) ? r : []).some((x) => x?.status === 429)
export function novaPausa(anterior, r, agora = Date.now()) {
  const seguidas = (anterior?.seguidas ?? 0) + 1
  const pedido = Math.max(0, ...(Array.isArray(r) ? r : []).map((x) => (x?.status === 429 && Number(x.esperar)) || 0)) * 1000
  return { seguidas, em: agora, ate: agora + Math.min(60 * MIN, Math.max(pedido, Math.min(30 * MIN, 5 * MIN * 2 ** (seguidas - 1)))) }
}
/** Ainda em pausa? O teto de 1 hora protege de um relógio do celular que voltou no tempo. */
export const emPausa = (pausa, agora = Date.now()) => !!pausa?.ate && agora < pausa.ate && pausa.ate - agora <= 60 * MIN
/** Na hora seguinte a uma pausa o celular lê uma compra por ciclo, para não bater no limite de novo. */
export const porCiclo = (pausa, agora = Date.now()) => (pausa?.ate && agora >= pausa.ate && agora - pausa.ate < 60 * MIN ? 1 : POR_CICLO)

/** Modelos de endereço do chat a testar (o que já deu certo primeiro). */
export const modelosChat = (modelo) => (modelo ? [modelo, ...vigiaChat.CANDIDATOS.filter((m) => m !== modelo)] : [...vigiaChat.CANDIDATOS])

export const codigoChat = (modelo, alvo) => {
  const urls = vigiaChat.urlsDe(modelo, ORIGEM, alvo.chave, alvo.itens)
  return urls.length ? vigiaChat.codigoLerChat(urls) : null
}
export const quadroDevido = (anterior, agora) => vigiaQuadro.quadroDevido(anterior, agora)
export const codigoQuadro = (alvo) => vigiaQuadro.codigoLerQuadro(vigiaQuadro.urlsQuadro(ORIGEM, alvo.chave))
export const itensDevidos = (anterior, agora) => vigiaItens.itensDevidos(anterior, agora)
export const codigoItens = (alvo) => (alvo.itens.length ? vigiaItens.codigoLerItens(vigiaItens.urlsItens(ORIGEM, alvo.chave, alvo.itens)) : null)
export const sessaoRecusada = (r) => vigiaChat.sessaoRecusada(r)
/** Renova o token do portal antes de vencer, pelo endpoint do próprio portal (desktop/src/tokenPortal.cjs). */
export const codigoManterSessao = () => tokenPortal.codigoManterSessao()
/** Manutenção da sessão no máximo uma vez por minuto (o ciclo do app é de 1 minuto). */
export const INTERVALO_SESSAO = MIN

/** Motivo de uma leitura de chat sem sucesso, por endereço tentado (sem o conteúdo das respostas). */
export function motivoFalhaCelular(tentados) {
  if (!tentados?.length) return 'nenhum endereço do chat foi tentado'
  return tentados.map(({ modelo, r }) => {
    const nome = String(modelo).replace('{origem}', '').replace('{chave}', '…')
    return nome + ' → ' + (r == null ? 'sem resposta do portal em 45 s (página escondida ocupada ou recarregando)' : vigiaChat.motivoFalha(r))
  }).join(' | ')
}

/**
 * Respostas do chat → eventos novos e o cursor a gravar. null quando nenhuma resposta parece chat.
 * [vazioVale]: resposta 2xx vazia ("", null, {}) conta como chat sem mensagens; só com o endereço que já leu um chat
 * neste celular (com um endereço de teste seria impossível distinguir de um endereço errado).
 */
/**
 * A resposta vazia deste endereço vale como "chat sem mensagens"? Sim para o endereço que já leu um chat neste celular
 * e também quando, nesta mesma compra, outro endereço do chat respondeu 404: o serviço distingue rotas, então um 2xx
 * vazio é o chat de verdade, ainda sem mensagens. Sem isso, um celular cujas compras ainda não têm mensagem nunca
 * aprendia o endereço e ficava em "sem leitura" para sempre (19/12/2026).
 */
export function vazioValeChat(modelo, modeloAprendido, tentados) {
  if (modelo === modeloAprendido) return true
  return (tentados ?? []).some(({ modelo: m, r }) => m !== modelo && Array.isArray(r) && r.length > 0 && r.every((x) => x?.status === 404))
}

export function lerChat(respostas, anterior, { empresas = [], agora = new Date(), vazioVale = false } = {}) {
  const boas = (respostas ?? []).filter((x) => x?.ok && (vigiaChat.pareceChat(x.corpo) || (vazioVale && !x.grande && vigiaChat.chatVazio(x.corpo))))
  if (!boas.length) return null
  const ctx = { empresas, agora }
  const eventos = boas.flatMap((x) => (vigiaChat.pareceChat(x.corpo) ? comprasgov.lerResposta(x.url, x.corpo, ctx).eventos : []))
  const { novos, vistos } = vigiaChat.separarNovos(eventos, anterior, agora)
  return { novos, vistos }
}

/** Respostas do quadro informativo → eventos. null quando alguma das três listas não respondeu. */
export function lerQuadro(respostas, anterior, { empresas = [], agora = new Date() } = {}) {
  const lidas = (respostas ?? []).map((x) => (x?.ok ? vigiaQuadro.lerInformativos(x.url, x.corpo) : null))
  if (!lidas.length || lidas.some((x) => x == null)) return null
  return vigiaQuadro.eventosQuadro(lidas.flat(), anterior, { agora, empresas })
}

/** Respostas dos itens monitorados → eventos e a nova referência de cada item. */
export function lerItens(respostas, anterior, { empresas = [], agora = new Date(), chave = '' } = {}) {
  const atuais = vigiaItens.lerItens(respostas ?? [], empresas.map((e) => e.cnpj))
  const anteriores = anterior?.itens ?? {}
  return { eventos: vigiaItens.eventosItens(atuais, anteriores, { agora, chave }), itens: { ...anteriores, ...atuais } }
}

/** Compras sem leitura há mais de 90 dias saem do estado guardado no celular. */
export function limparEstado(estado, agora = new Date()) {
  const limite = agora.getTime() - 90 * 24 * 3600e3
  return Object.fromEntries(Object.entries(estado ?? {}).filter(([, v]) => Math.max(v?.lidoEm ?? 0, v?.quadroLidoEm ?? 0, v?.itensLidoEm ?? 0) >= limite))
}

/** Título curto de uma compra (UASG · número/ano) quando o LicitaForce ainda não tem um. */
export function tituloDaChave(chave) {
  return comprasgov.tituloDaChave ? comprasgov.tituloDaChave(chave) : `Compra ${chave}`
}

/** Itens que ainda faltam liberar, com o texto e o ajuste do Android de cada um. */
export function itensAjustes(p, inicioConfirmado) {
  if (!p) return null
  const itens = [
    { id: 'notificacoes', titulo: 'Notificações', texto: 'Para o vigia aparecer na barra e você receber os avisos.', feito: !!p.notificacoes },
    { id: 'bateria', titulo: 'Bateria sem restrição', texto: 'Sem isso o Android corta a internet do app com a tela apagada e o sinal para.', feito: !!p.bateria },
    { id: 'sobrepor', titulo: 'Aparecer sobre outros apps', texto: 'Deixa o app reabrir o vigia sozinho quando o Android o encerra.', feito: !!p.sobrepor },
  ]
  if (p.inicio) itens.push({ id: 'inicio', titulo: 'Início automático', texto: 'Na tela que abrir, ligue o LicitaForce Sentinela (início automático ou execução em segundo plano). Depois toque em "Já liberei".', feito: !!inicioConfirmado, confirmar: true })
  return itens
}
