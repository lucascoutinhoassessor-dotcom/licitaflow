import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { supabasePublico } from '@/lib/supabase'
import { useCatalogoPlanos } from '@/hooks/useCatalogoPlanos'
import { aliasPublicoCampanha, checkoutCampanha, planoDeCampanha, slugValido, videoCampanha, type Campanha } from '@/lib/campanhas'
import { pixelsCampanha } from '@/lib/pixelsCampanha'
import { precoCiclo } from '@/lib/checkout'
import { SecoesComerciais } from './SecoesComerciais'
import { FormularioLead } from './FormularioLead'

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

export function Oferta({ slug, campanha, previa = false }: { slug: string; campanha: Campanha; previa?: boolean }) {
  const [videoAberto, setVideoAberto] = useState(false)
  const chave = `lf-medicao-campanha:${slug}`
  const [preferencia, setPreferencia] = useState(() => {
    try { return localStorage.getItem(chave) } catch { return null }
  })
  const [configurar, setConfigurar] = useState(false)
  const pixels = useRef<ReturnType<typeof pixelsCampanha> | null>(null)
  const video = videoCampanha(campanha.video)
  const mede = !previa && Boolean(campanha.meta || campanha.ga4 || campanha.ads)
  const catalogo = useCatalogoPlanos(true)
  const plano = catalogo.data?.find(item => item.id === campanha.plano && planoDeCampanha(item))
  const formulario = campanha.formulario?.ativo
    ? <FormularioLead slug={slug} config={campanha.formulario} previa={previa} /> : null

  useEffect(() => {
    if (previa) return
    const tituloAnterior = document.title
    document.title = campanha.titulo + ' | LicitaForce'
    return () => { document.title = tituloAnterior }
  }, [campanha.titulo, previa])

  useEffect(() => {
    if (preferencia === 'sim' && mede && !pixels.current) {
      pixels.current = pixelsCampanha(campanha)
      pixels.current.visita()
    }
  }, [preferencia, mede, campanha])

  function escolher(aceitar: boolean) {
    const escolha = aceitar ? 'sim' : 'nao'
    try { localStorage.setItem(chave, escolha) } catch { /* Preferência vale para esta visita. */ }
    setPreferencia(escolha)
    setConfigurar(false)
    if (!aceitar && pixels.current) window.location.reload()
  }

  const acao = plano ? <>
    <p className="text-slate-200">{plano.nome} · {moeda.format(precoCiclo(plano, campanha.ciclo).cobrado / 100)} por {campanha.ciclo === 'anual' ? 'ano' : 'mês'}</p>
    {previa ? <span className="rounded-full bg-emerald-300 px-8 py-4 font-bold text-slate-950">{campanha.botao}</span>
      : <a className="rounded-full bg-emerald-300 px-8 py-4 font-bold text-slate-950 hover:bg-emerald-200"
        href={checkoutCampanha(campanha, window.location.search)}
        onClick={() => { if (preferencia === 'sim') pixels.current?.checkout() }}>
        {campanha.botao}
      </a>}
  </> : catalogo.isPending ? <p role="status">Consultando disponibilidade do plano…</p>
    : catalogo.isError ? <button className="underline" onClick={() => void catalogo.refetch()}>Consultar plano novamente</button>
    : <p role="status">Esta oferta está indisponível para assinatura.</p>
  const chamada = campanha.plano ? acao : formulario && !previa
    ? <a href="#formulario-campanha" className="rounded-full bg-emerald-300 px-6 py-3 font-bold text-slate-950">Solicitar atendimento</a> : null

  return (
    <div className={`${previa ? '' : 'min-h-screen'} bg-slate-950 text-white`}>
      <header className="mx-auto max-w-6xl px-6 py-6">
        {previa ? <span className="text-xl font-bold">LicitaForce</span> : <a className="text-xl font-bold" href="/">LicitaForce</a>}
      </header>
      <main>
        <div className="mx-auto grid max-w-6xl gap-10 bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,.15),_transparent_65%)] px-6 py-12 md:py-16">
        <section className="mx-auto grid w-full max-w-3xl justify-items-center gap-6 text-center">
          <h1 className="text-4xl font-bold tracking-tight md:text-6xl">{campanha.titulo}</h1>
          {campanha.descricao && <p className="whitespace-pre-line text-lg leading-relaxed text-slate-300">{campanha.descricao}</p>}
          {campanha.formulario?.posicao === 'antes-video' && formulario}
          {video && (videoAberto && !previa
            ? <iframe className="aspect-video w-full rounded-2xl bg-black" src={video} title="Vídeo de apresentação" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
            : <button type="button" disabled={previa} onClick={() => setVideoAberto(true)} className="aspect-video w-full rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-slate-900 to-emerald-950 text-lg font-semibold hover:border-emerald-400">▶ Assistir ao vídeo de apresentação</button>)}
          {campanha.formulario?.posicao !== 'antes-video' && formulario}
          {campanha.plano && chamada}
          {campanha.beneficios.trim() && <ul className="grid gap-3 text-left text-slate-200">
            {campanha.beneficios.split('\n').filter(linha => linha.trim()).map((linha, indice) => <li key={indice}>✓ {linha}</li>)}
          </ul>}
        </section>
        </div>
        {!!campanha.secoes?.length && <SecoesComerciais secoes={campanha.secoes} acao={chamada} />}
      </main>
      {mede && <footer className="mx-auto max-w-6xl px-6 pb-8">
        <button className="text-sm text-slate-400 underline" onClick={() => setConfigurar(true)}>Preferências de medição</button>
      </footer>}
      {mede && (!preferencia || configurar) && <aside aria-label="Preferências de medição"
        className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-lg rounded-xl border border-slate-600 bg-slate-900 p-5 shadow-xl">
        <p className="mb-4 text-sm text-slate-200">Você permite o uso de cookies e tags da Meta e do Google para medir visitas e cliques no botão de assinatura?</p>
        <div className="flex flex-wrap gap-3">
          <button className="rounded-lg border border-slate-500 px-4 py-2 text-sm" onClick={() => escolher(false)}>Recusar</button>
          <button className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-950" onClick={() => escolher(true)}>Permitir</button>
        </div>
      </aside>}
    </div>
  )
}

export default function CampanhaPublica({ alias = false }: { alias?: boolean }) {
  const { slug = '' } = useParams()
  const valida = slugValido(slug) && (!alias || aliasPublicoCampanha('/' + slug))
  const consulta = useQuery({
    queryKey: ['campanha-publica', slug],
    enabled: valida,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabasePublico.from('landing_campanhas').select('conteudo')
        .eq('slug', slug).eq('publicada', true).abortSignal(signal).maybeSingle()
      if (error) throw error
      return (data?.conteudo as Campanha | undefined) ?? null
    },
  })
  if (valida && consulta.isPending) return <p className="p-8" role="status">Carregando página…</p>
  if (consulta.isError) return <p className="p-8" role="alert">Não foi possível carregar a campanha. <button className="underline" onClick={() => void consulta.refetch()}>Tentar novamente</button></p>
  if (!consulta.data) return <p className="p-8">Campanha indisponível. <a className="underline" href="/">Ir para a LicitaForce</a></p>
  return <Oferta key={slug} slug={slug} campanha={consulta.data} />
}
