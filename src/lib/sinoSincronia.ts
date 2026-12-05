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
export function notificacoesDosItens<N extends { data?: { url?: unknown;aviso?:unknown;item?:unknown } | null }>(notificacoes: N[], itens: ItemComLink[], origem: string): N[] {
  const telas = new Set(itens.map((x) => (x.tipo === 'aviso' ? '/app/avisos' : caminhoDaNotificacao(x.link ?? '/app', origem) ?? '/app')).filter((t) => t !== '/app'))
  return notificacoes.filter((n) => {
    if(typeof n.data?.item==='string')return itens.some(x=>`${x.tipo}:${x.id ?? ''}`===n.data?.item)
    if(typeof n.data?.aviso==='string')return itens.some(x=>x.tipo==='aviso'&&x.id===n.data?.aviso)
    const c = caminhoDaNotificacao(n.data?.url, origem)
    return !!c && telas.has(c)
  })
}

/** Compartilhado pelo sino e pela central, para remover da bandeja os itens lidos. */
export function fecharNotificacoesLidas(itens:ItemComLink[]){
 if(!('serviceWorker' in navigator))return
 notificacoesDaBarra().then(lista=>notificacoesDosItens(lista,itens,location.origin).forEach(n=>n.close())).catch(()=>undefined)
}

interface NotificacaoDaBarra { timestamp?: number; data?: { url?: unknown; aviso?: unknown; item?: unknown } | null }

const chaveDoItem = (x: ItemComLink) => `${x.tipo}:${x.id ?? ''}`

/**
 * Como deixar a barra do celular igual ao sino. No Android o número do ícone é a quantidade de notificações na
 * barra (o setAppBadge não vale lá), então:
 * - `fechar`: notificações sem item não lido correspondente (pelo item, pelo aviso ou pela tela), as mais novas
 *   ficam; e nunca ficam mais notificações do que itens não lidos;
 * - `repor`: itens não lidos sem notificação na barra (gravados só no sino, push que não chegou ou arrastado).
 * Notificações que chegaram depois da consulta do sino (`consultadoEm`) não são tocadas, e enquanto houver alguma
 * nada é reposto: o item dela ainda pode não ter vindo. `completo` = `naoLidos` tem todos os não lidos; sem isso
 * só o teto total vale.
 */
export function planoDaBarra<N extends NotificacaoDaBarra, T extends ItemComLink>(
  notificacoes: N[], naoLidos: T[], totalNaoLidos: number, completo: boolean, consultadoEm: number, origem: string,
): { fechar: N[]; repor: T[] } {
  const antigas = notificacoes.filter((n) => !(typeof n.timestamp === 'number' && n.timestamp > consultadoEm))
  const novas = notificacoes.length - antigas.length
  const ordenadas = [...antigas].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
  const fechar = new Set<N>()
  const casados = new Set<T>()
  if (completo) {
    const livre = (f: (x: T) => boolean) => naoLidos.find((x) => !casados.has(x) && f(x))
    const tela = (x: T) => (x.tipo === 'aviso' ? '/app/avisos' : caminhoDaNotificacao(x.link ?? '/app', origem) ?? '/app')
    for (const n of ordenadas) {
      const item = n.data?.item, aviso = n.data?.aviso
      const par = typeof item === 'string' && item ? livre((x) => chaveDoItem(x) === item)
        : typeof aviso === 'string' && aviso ? livre((x) => x.tipo === 'aviso' && x.id === aviso)
          : livre((x) => tela(x) === (caminhoDaNotificacao(n.data?.url ?? '/app/avisos', origem) ?? ''))
      if (par) casados.add(par)
      else fechar.add(n)
    }
  }
  // Teto: as que restaram, somadas às que chegaram depois da consulta, nunca passam do total não lido.
  let vagas = Math.max(0, totalNaoLidos - novas)
  for (const n of ordenadas) {
    if (fechar.has(n)) continue
    if (vagas > 0) vagas--
    else fechar.add(n)
  }
  return {
    fechar: notificacoes.filter((n) => fechar.has(n)),
    repor: completo && !novas ? naoLidos.filter((x) => !casados.has(x) && x.id) : [],
  }
}

/** Só o que sobra na barra (ver planoDaBarra). */
export const notificacoesExcedentes = <N extends NotificacaoDaBarra>(notificacoes: N[], naoLidos: ItemComLink[], totalNaoLidos: number, completo: boolean, consultadoEm: number, origem: string) =>
  planoDaBarra(notificacoes, naoLidos, totalNaoLidos, completo, consultadoEm, origem).fechar

/** Escopo do app do cliente instalado: o registro do push (src/lib/push.ts). */
const ESCOPO_APP = '/cliente/'

/** Notificações da barra de todos os registros deste site (o da raiz guarda as de antes da mudança de escopo). */
async function notificacoesDaBarra() {
  const regs = await navigator.serviceWorker.getRegistrations()
  return (await Promise.all(regs.map((r) => r.getNotifications().catch(() => [] as Notification[])))).flat()
}

export interface ItemDoSino extends ItemComLink { titulo?: string; texto?: string; data?: string }

/**
 * Deixa a barra do celular igual ao sino (o ícone do Android conta a barra): fecha o que já foi lido e, no
 * Android, repõe sem som os não lidos que faltam, pelo registro do app instalado, para o número aparecer no ícone.
 */
export function espelharBarra(naoLidos: ItemDoSino[], totalNaoLidos: number, consultadoEm: number) {
  if (!('serviceWorker' in navigator)) return
  void (async () => {
    const lista = await notificacoesDaBarra()
    const { fechar, repor } = planoDaBarra(lista, naoLidos, totalNaoLidos, naoLidos.length >= totalNaoLidos, consultadoEm, location.origin)
    fechar.forEach((n) => n.close())
    if (!repor.length || !/Android/i.test(navigator.userAgent) || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const reg = await navigator.serviceWorker.getRegistration(ESCOPO_APP)
    if (!reg || new URL(reg.scope).pathname !== ESCOPO_APP) return
    await Promise.all(repor.map((x) => {
      const titulo = String(x.titulo ?? '').trim(), texto = String(x.texto ?? '').replace(/\s*\n\s*/g, ' ').trim()
      const quando = Date.parse(x.data ?? '')
      return reg.showNotification('LicitaForce', {
        body: (titulo ? (texto ? `${titulo}: ${texto}` : titulo) : texto).slice(0, 300),
        silent: true,
        icon: '/icons/icone-192.png',
        badge: '/icons/badge-96.png',
        tag: `sino-${chaveDoItem(x)}`,
        ...(Number.isFinite(quando) ? { timestamp: quando } : {}),
        data: { url: telaDoItem(x) === '/app/avisos' ? '/app/avisos' : (x.link ?? '/app'), aviso: x.tipo === 'aviso' ? x.id : null, item: chaveDoItem(x) },
      } as NotificationOptions).catch(() => undefined)
    }))
  })().catch(() => undefined)
}
