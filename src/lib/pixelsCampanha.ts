import { adsValido, conversaoValida, ga4Valido, metaValido, type Campanha } from './campanhas'

type Pixel = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void
  queue: unknown[][]
  push?: Pixel
  loaded: boolean
  version: string
}
type Google = (...args: unknown[]) => void
const navegador = window as Window & { fbq?: Pixel; _fbq?: Pixel; gtag?: Google; dataLayer?: unknown[] }

function carregar(id: string, src: string) {
  if (document.getElementById(id)) return
  const script = document.createElement('script')
  script.id = id
  script.src = src
  script.async = true
  document.head.append(script)
}

export function pixelsCampanha(campanha: Campanha) {
  const meta = metaValido(campanha.meta) ? campanha.meta : ''
  const ga4 = ga4Valido(campanha.ga4) ? campanha.ga4 : ''
  const ads = adsValido(campanha.ads) ? campanha.ads : ''
  if (meta && !navegador.fbq) {
    const pixel = Object.assign((...args: unknown[]) => {
      if (pixel.callMethod) pixel.callMethod(...args)
      else pixel.queue.push(args)
    }, { queue: [] as unknown[][], loaded: true, version: '2.0' }) as Pixel
    pixel.push = pixel
    navegador.fbq = navegador._fbq = pixel
    navegador.fbq('set', 'autoConfig', false, meta)
    navegador.fbq('init', meta)
    carregar('campanha-meta', 'https://connect.facebook.net/en_US/fbevents.js')
  }
  const tag = ga4 || ads
  if (tag && !navegador.gtag) {
    const camada = navegador.dataLayer ??= []
    // A fila do gtag.js usa o objeto arguments do snippet oficial.
    // eslint-disable-next-line prefer-rest-params
    navegador.gtag = function () { camada.push(arguments) }
    navegador.gtag('js', new Date())
    for (const destino of [ga4, ads].filter(Boolean)) {
      navegador.gtag('config', destino, { send_page_view: false, allow_enhanced_conversions: false })
    }
    carregar('campanha-google', `https://www.googletagmanager.com/gtag/js?id=${tag}`)
  }
  return {
    visita() {
      if (meta) navegador.fbq?.('trackSingle', meta, 'PageView')
      if (ga4) navegador.gtag?.('event', 'page_view', { send_to: ga4 })
    },
    checkout() {
      if (meta) navegador.fbq?.('trackSingleCustom', meta, 'CheckoutClick')
      if (ga4) navegador.gtag?.('event', 'checkout_click', { send_to: ga4 })
      if (ads && conversaoValida(campanha.conversao)) {
        navegador.gtag?.('event', 'conversion', { send_to: `${ads}/${campanha.conversao}` })
      }
    },
  }
}
