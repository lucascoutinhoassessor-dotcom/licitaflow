// Sincronia entre o sino e as notificações do aparelho (a barra do celular, que é o que o Android conta no ícone).
// - Tocar num push abre a tela dele com ?de=push: os itens do sino daquela tela viram lidos.
// - Marcar como lido no sino fecha, na barra, as notificações que levam à mesma tela.
// Avisos do master não têm link próprio: o push deles abre /app/avisos.

export interface ItemComLink { tipo: 'aviso' | 'mensagem'; link: string | null;id?:string }

/** Tela de destino de um item no sino. */
export const telaDoItem = (x: ItemComLink) => (x.tipo === 'aviso' ? '/app/avisos' : x.link ?? '/app')

/** Itens que o push aberto nesta tela representa. A tela inicial (/app) não marca nada, por ser genérica. */
export function itensDaTela<T extends ItemComLink>(itens: T[], pathname: string): T[] {
  const tela = pathname.replace(/\/+$/, '') || '/'
  if (tela === '/app' || tela === '/') return []
  return itens.filter((x) => telaDoItem(x) === tela)
}

/** Caminho (sem domínio nem ?de=push) para onde uma notificação do aparelho leva. */
export function caminhoDaNotificacao(url: unknown, origem: string): string | null {
  if (typeof url !== 'string' || !url) return null
  try {
    const u = new URL(url, origem)
    return u.origin === new URL(origem).origin ? u.pathname.replace(/\/+$/, '') || '/' : null
  } catch {
    return null
  }
}

/** Notificações do aparelho que levam às telas dos itens lidos. */
export function notificacoesDosItens<N extends { data?: { url?: unknown;aviso?:unknown } | null }>(notificacoes: N[], itens: ItemComLink[], origem: string): N[] {
  const telas = new Set(itens.map(telaDoItem).filter((t) => t !== '/app'))
  return notificacoes.filter((n) => {
    if(typeof n.data?.aviso==='string')return itens.some(x=>x.tipo==='aviso'&&x.id===n.data?.aviso)
    const c = caminhoDaNotificacao(n.data?.url, origem)
    return !!c && telas.has(c)
  })
}

/** Compartilhado pelo sino e pela central, para remover da bandeja os itens lidos. */
export function fecharNotificacoesLidas(itens:ItemComLink[]){
 if(!('serviceWorker' in navigator))return
 navigator.serviceWorker.getRegistration().then(reg=>reg?.getNotifications())
  .then(lista=>notificacoesDosItens(lista??[],itens,location.origin).forEach(n=>n.close())).catch(()=>undefined)
}

interface NotificacaoDaBarra { timestamp?: number; data?: { url?: unknown; aviso?: unknown } | null }

/**
 * Notificações da barra que sobram em relação ao sino. No Android o número do ícone é a quantidade de
 * notificações na barra (o setAppBadge não vale lá), então a barra precisa espelhar o sino:
 * - comunicado identificado fica só se aquele aviso ainda não foi lido;
 * - as demais ficam até a quantidade de itens não lidos que levam à mesma tela (as mais novas primeiro);
 * - nunca ficam mais notificações do que itens não lidos.
 * Notificações que chegaram depois da consulta do sino (`consultadoEm`) não são tocadas: o item delas ainda não veio.
 * `completo` = a lista `naoLidos` tem todos os não lidos; sem isso só o teto total é aplicado.
 */
export function notificacoesExcedentes<N extends NotificacaoDaBarra>(
  notificacoes: N[], naoLidos: ItemComLink[], totalNaoLidos: number, completo: boolean, consultadoEm: number, origem: string,
): N[] {
  const antigas = notificacoes.filter((n) => !(typeof n.timestamp === 'number' && n.timestamp > consultadoEm))
  const novas = notificacoes.length - antigas.length
  const ordenadas = [...antigas].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
  const fechar = new Set<N>()
  if (completo) {
    const avisos = new Set(naoLidos.filter((x) => x.tipo === 'aviso').map((x) => x.id))
    const cota = new Map<string, number>()
    for (const x of naoLidos) {
      const tela = x.tipo === 'aviso' ? '/app/avisos' : caminhoDaNotificacao(x.link ?? '/app', origem) ?? '/app'
      cota.set(tela, (cota.get(tela) ?? 0) + 1)
    }
    for (const n of ordenadas) {
      const aviso = n.data?.aviso
      if (typeof aviso === 'string' && aviso) {
        if (avisos.has(aviso)) cota.set('/app/avisos', (cota.get('/app/avisos') ?? 0) - 1)
        else fechar.add(n)
        continue
      }
      const tela = caminhoDaNotificacao(n.data?.url ?? '/app/avisos', origem) ?? ''
      const resta = cota.get(tela) ?? 0
      if (resta > 0) cota.set(tela, resta - 1)
      else fechar.add(n)
    }
  }
  // Teto: as que restaram, menos as mais novas que o sino já tem, nunca passam do total não lido.
  let vagas = Math.max(0, totalNaoLidos - novas)
  for (const n of ordenadas) {
    if (fechar.has(n)) continue
    if (vagas > 0) vagas--
    else fechar.add(n)
  }
  return notificacoes.filter((n) => fechar.has(n))
}

/** Deixa na barra do celular só o que o sino mostra como não lido (o ícone do Android conta a barra). */
export function espelharBarra(naoLidos: ItemComLink[], totalNaoLidos: number, consultadoEm: number) {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.getRegistration().then((reg) => reg?.getNotifications())
    .then((lista) => notificacoesExcedentes(lista ?? [], naoLidos, totalNaoLidos, naoLidos.length >= totalNaoLidos, consultadoEm, location.origin)
      .forEach((n) => n.close()))
    .catch(() => undefined)
}
