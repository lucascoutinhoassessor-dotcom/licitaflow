import { PREFIXO_CLIENTE } from './pwa'
import type { PlanoCatalogo } from '@/hooks/useCatalogoPlanos'
import type { SecaoComercial } from './modeloVsl'
import type { FormularioCampanha } from './formularioCampanha'

export interface Campanha {
  titulo: string
  descricao: string
  beneficios: string
  video: string
  plano: string
  ciclo: 'mensal' | 'anual'
  botao: string
  meta: string
  ga4: string
  ads: string
  conversao: string
  secoes?: SecaoComercial[]
  formulario?: FormularioCampanha
}

export const campanhaVazia: Campanha = {
  titulo: '', descricao: '', beneficios: '', video: '', plano: '', ciclo: 'mensal',
  botao: 'Assinar agora', meta: '', ga4: '', ads: '', conversao: '',
}

export const slugValido = (slug: string) => slug.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)
export const segmentosReservados = new Set([
  'api', 'app', 'apresentacao', 'assets', 'baixar', 'cadastro', 'campanha', 'celular', 'checkout', 'cliente', 'cobrancas',
  'confirmar-email', 'convite', 'entrar', 'guias', 'icons', 'master', 'mercados', 'obrigado', 'onboarding',
  'oportunidade', 'pdfjs', 'pncp-arquivos', 'recuperar-senha', 'redefinir-senha', 'sb', 'social', 'sons', 'suporte',
])

export function aliasPublicoCampanha(path: string) {
  const slug = /^\/([a-z0-9-]+)\/?$/.exec(path)?.[1]
  return !!slug && slugValido(slug) && !segmentosReservados.has(slug)
}

export function caminhoCampanha(slug: string) {
  return aliasPublicoCampanha('/' + slug) ? '/' + slug : '/campanha/' + slug
}
export const metaValido = (id: string) => /^\d{5,25}$/.test(id)
export const ga4Valido = (id: string) => /^G-[A-Z0-9]+$/.test(id)
export const adsValido = (id: string) => /^AW-\d+$/.test(id)
export const conversaoValida = (id: string) => /^[A-Za-z0-9_-]+$/.test(id)

export function planoDeCampanha(plano: PlanoCatalogo) {
  return plano.ativo && !['trial', 'cancelado'].includes(plano.id) && plano.mensal_centavos >= 100
}

export function videoCampanha(valor: string) {
  try {
    const url = new URL(valor)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
    if (['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)) {
      const id = url.hostname === 'youtu.be' ? url.pathname.slice(1)
        : url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:embed|shorts)\/([^/]+)$/.exec(url.pathname)?.[1]
      if (id && /^[\w-]{11}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`
    }
    if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(url.hostname)) {
      const video = /^\/(?:video\/)?(\d+)(?:\/([a-f0-9]+))?\/?$/.exec(url.pathname)
      if (video) {
        const hash = video[2] || url.searchParams.get('h')
        return `https://player.vimeo.com/video/${video[1]}?autoplay=1${hash && /^[a-f0-9]+$/.test(hash) ? `&h=${hash}` : ''}`
      }
    }
  } catch {
    return null
  }
  return null
}

export function checkoutCampanha(campanha: Campanha, busca: string) {
  const parametros = new URLSearchParams({ plano: campanha.plano, ciclo: campanha.ciclo })
  const origem = new URLSearchParams(busca)
  for (const chave of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id']) {
    const valor = origem.get(chave)
    if (valor) parametros.set(chave, valor.slice(0, 250))
  }
  return `${PREFIXO_CLIENTE}/checkout?${parametros}`
}
