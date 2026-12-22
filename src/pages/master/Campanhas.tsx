import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCatalogoPlanos } from '@/hooks/useCatalogoPlanos'
import { supabase } from '@/lib/supabase'
import { adsValido, campanhaVazia, caminhoCampanha, conversaoValida, ga4Valido, metaValido, planoDeCampanha, slugValido, videoCampanha, type Campanha } from '@/lib/campanhas'
import { modeloVsl, sugerirSlug } from '@/lib/modeloVsl'
import { Oferta } from '@/pages/landing/CampanhaPublica'
import { EditorSecoesComerciais } from './landing/EditorSecoesComerciais'
import { EditorFormularioCampanha } from './landing/EditorFormularioCampanha'
import { formularioInicial, formularioValido } from '@/lib/formularioCampanha'
import { Link } from 'react-router-dom'
import { LinkRastreavel } from './landing/LinkRastreavel'

interface Registro { slug: string; publicada: boolean; conteudo: Campanha }
type Acao = 'rascunho' | 'publicar' | 'retirar' | 'excluir'
type CampoTexto = Exclude<keyof Campanha, 'ciclo' | 'plano' | 'secoes' | 'formulario'>

const campo = 'mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm'
const botao = 'rounded-md border px-4 py-2 text-sm font-medium disabled:opacity-50'
const porPagina = 24

export default function Campanhas() {
  const [slug, setSlug] = useState('')
  const [existente, setExistente] = useState(false)
  const [conteudo, setConteudo] = useState<Campanha>(campanhaVazia)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const [pagina, setPagina] = useState(0)
  const [previa, setPrevia] = useState(false)
  const [largura, setLargura] = useState('100%')
  const queryClient = useQueryClient()
  const catalogo = useCatalogoPlanos(true)
  const planos = catalogo.data?.filter(planoDeCampanha)
  const lista = useQuery({
    queryKey: ['campanhas-master', pagina],
    queryFn: async ({ signal }) => {
      const { data, error, count } = await supabase.from('landing_campanhas')
        .select('slug,publicada,conteudo', { count: 'exact' }).eq('publicada', false).order('slug')
        .range(pagina * porPagina, (pagina + 1) * porPagina - 1).abortSignal(signal)
      if (error) throw error
      return { registros: data as Registro[], total: count ?? 0 }
    },
  })
  const statusPublicacao = useQuery({
    queryKey: ['campanhas-master', 'publicada', slug],
    enabled: existente,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('landing_campanhas').select('slug')
        .eq('slug', slug).eq('publicada', true).abortSignal(signal).maybeSingle()
      if (error) throw error
      return !!data
    },
  })
  const publicada = statusPublicacao.data
  const salvar = useMutation({
    mutationFn: async ({ acao, dados }: { acao: Acao; dados: Campanha }) => {
      const tabela = supabase.from('landing_campanhas')
      const rascunho = { slug, publicada: false, conteudo: dados }
      const registros = acao === 'publicar' ? [rascunho, { ...rascunho, publicada: true }] : [rascunho]
      const { error } = acao === 'excluir' ? await tabela.delete().eq('slug', slug)
        : acao === 'retirar'
        ? await tabela.delete().eq('slug', slug).eq('publicada', true)
        : await (existente ? tabela.upsert(registros, { onConflict: 'slug,publicada' }) : tabela.insert(registros))
      if (error) throw new Error(error.code === '23505' ? 'Já existe uma campanha com esse endereço.' : error.message)
    },
    onSuccess: async (_, { acao, dados }) => {
      if (acao === 'excluir') {
        editar()
        setPagina(0)
      } else if (acao !== 'retirar') {
        setExistente(true)
        setConteudo(dados)
      }
      setMensagem({ publicar: 'Campanha publicada.', retirar: 'Campanha retirada do ar.', rascunho: 'Rascunho salvo.', excluir: 'Campanha excluída.' }[acao])
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['campanhas-master'] }),
        queryClient.invalidateQueries({ queryKey: ['campanha-publica', slug] }),
      ])
    },
    onError: falha => setErro(falha.message),
  })

  function editar(registro?: Registro) {
    setSlug(registro?.slug ?? '')
    setExistente(!!registro)
    setConteudo(registro?.conteudo ?? campanhaVazia)
    setErro('')
    setMensagem('')
    setPrevia(false)
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    const acionador = (evento.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    const acao = acionador?.value === 'publicar' ? 'publicar' : 'rascunho'
    const dados = { ...conteudo }
    for (const chave of Object.keys(campanhaVazia) as (CampoTexto | 'ciclo' | 'plano')[]) {
      if (chave !== 'ciclo') dados[chave] = conteudo[chave].trim()
    }
    if (dados.formulario) {
      dados.formulario = { ...dados.formulario, titulo: dados.formulario.titulo.trim(), finalidade: dados.formulario.finalidade.trim(),
        campos: dados.formulario.campos.map(campo => ({ ...campo, rotulo: campo.rotulo.trim(),
          opcoes: campo.opcoes?.map(opcao => opcao.trim()).filter(Boolean) })) }
    }
    setMensagem('')
    const invalidos = !slugValido(slug) ? 'Use letras minúsculas, números e hífens no endereço.'
      : new TextEncoder().encode(JSON.stringify(dados)).length > 22000 ? 'A página excedeu o tamanho disponível. Reduza o texto de algumas seções.'
      : dados.video && !videoCampanha(dados.video) ? 'Informe um link válido do YouTube ou Vimeo.'
      : dados.meta && !metaValido(dados.meta) ? 'O ID do Pixel da Meta deve conter apenas números.'
      : dados.ga4 && !ga4Valido(dados.ga4) ? 'Informe um ID do GA4 no formato G-XXXXXXXX.'
      : dados.ads && !adsValido(dados.ads) ? 'Informe um ID do Google Ads no formato AW-123456789.'
      : dados.conversao && (!dados.ads || !conversaoValida(dados.conversao)) ? 'Informe o ID do Google Ads e um rótulo de conversão válido.'
      : acao === 'publicar' && dados.formulario && !formularioValido(dados.formulario) ? 'Revise o título, a finalidade, os campos e as opções do formulário.'
      : acao === 'publicar' && (!dados.titulo || (!dados.formulario?.ativo && !dados.plano) || (dados.plano && (!dados.botao || !planos?.some(p => p.id === dados.plano))))
        ? 'Preencha o título e configure um formulário ou um plano ativo com botão de assinatura.'
        : ''
    setErro(invalidos)
    if (!invalidos) salvar.mutate({ acao, dados })
  }

  function texto(label: string, chave: CampoTexto, maxLength: number, placeholder?: string) {
    const props = { className: campo, maxLength, placeholder, value: conteudo[chave],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const valor = e.target.value
        if (chave === 'titulo' && !existente && (!slug || slug === sugerirSlug(conteudo.titulo))) setSlug(sugerirSlug(valor))
        setConteudo(atual => ({ ...atual, [chave]: valor }))
      } }
    return <label className="block text-sm font-medium">{label}
      {chave === 'descricao' || chave === 'beneficios' ? <textarea {...props} rows={3} /> : <input {...props} />}
    </label>
  }

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Marketing e Conversão</h1>
        <Link className="text-sm font-medium underline" to="/master/marketing/leads">Central de Leads</Link>
        <button type="button" className={botao} disabled={salvar.isPending} onClick={() => editar()}>Nova campanha</button>
      </div>
      {lista.isError && <p role="alert">Não foi possível carregar as campanhas. <button className="underline" onClick={() => void lista.refetch()}>Tentar novamente</button></p>}
      {lista.isPending && <p role="status">Carregando campanhas…</p>}
      <div className="flex flex-wrap gap-2">
        {lista.data?.registros.map(item => <button key={item.slug} type="button"
          className={botao} aria-pressed={existente && item.slug === slug} disabled={salvar.isPending}
          onClick={() => editar(item)}>{item.conteudo.titulo || item.slug}</button>)}
      </div>
      {(pagina > 0 || (lista.data?.total ?? 0) > porPagina) && <div className="flex items-center gap-3">
        <button type="button" className={botao} disabled={pagina === 0 || salvar.isPending} onClick={() => setPagina(p => p - 1)}>Anterior</button>
        <span className="text-sm">Página {pagina + 1}</span>
        <button type="button" className={botao} disabled={salvar.isPending || (pagina + 1) * porPagina >= (lista.data?.total ?? 0)} onClick={() => setPagina(p => p + 1)}>Próxima</button>
      </div>}
      <form onSubmit={enviar} className="space-y-5 rounded-xl border bg-card p-5">
        <fieldset className="space-y-4" disabled={salvar.isPending}>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={botao} onClick={() => {
              if (conteudo.secoes?.length && !window.confirm('Substituir as seções comerciais do rascunho pelo modelo VSL?')) return
              setConteudo(atual => ({ ...atual, titulo: atual.titulo || modeloVsl.titulo, descricao: atual.descricao || modeloVsl.descricao, secoes: modeloVsl.secoes }))
              if (!slug) setSlug('vsl')
            }}>Aplicar modelo VSL</button>
            <button type="button" className={botao} onClick={() => setPrevia(p => !p)} aria-expanded={previa}>{previa ? 'Fechar prévia' : 'Pré-visualizar rascunho'}</button>
            {existente && <button type="button" className={botao} onClick={() => {
              setSlug(sugerirSlug(slug.slice(0, 57) + '-copia'))
              setExistente(false)
              setMensagem('Cópia pronta para salvar como nova página.')
              setErro('')
            }}>Duplicar página</button>}
          </div>
          <label className="block text-sm font-medium">Endereço público
            <input className={campo} required maxLength={64} value={slug} readOnly={existente}
              placeholder="exemplo-campanha" onChange={e => setSlug(e.target.value)} />
          </label>
          {texto('Título', 'titulo', 140)}
          {texto('Apresentação da oferta', 'descricao', 1800)}
          {texto('Benefícios, um por linha', 'beneficios', 1800)}
          {texto('Link do vídeo de vendas (opcional)', 'video', 500, 'YouTube ou Vimeo')}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">Plano
              <select className={campo} value={conteudo.plano} onChange={e => setConteudo(c => ({ ...c, plano: e.target.value }))}>
                <option value="">Selecione um plano</option>
                {conteudo.plano && !planos?.some(p => p.id === conteudo.plano) && <option value={conteudo.plano}>{conteudo.plano} (indisponível)</option>}
                {planos?.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Cobrança
              <select className={campo} value={conteudo.ciclo} onChange={e => setConteudo(c => ({ ...c, ciclo: e.target.value === 'anual' ? 'anual' : 'mensal' }))}>
                <option value="mensal">Mensal</option><option value="anual">Anual</option>
              </select>
            </label>
          </div>
          {catalogo.isError && <p role="alert">Não foi possível carregar os planos. <button type="button" className="underline" onClick={() => void catalogo.refetch()}>Tentar novamente</button></p>}
          {texto('Texto do botão de assinatura', 'botao', 64)}
          <EditorSecoesComerciais secoes={conteudo.secoes ?? []} alterar={secoes => setConteudo(atual => ({ ...atual, secoes }))} />
          <EditorFormularioCampanha valor={conteudo.formulario ?? formularioInicial} salvar={formulario => setConteudo(atual => ({ ...atual, formulario }))} />
          <fieldset className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
            <legend className="px-2 font-semibold">Medição opcional</legend>
            {texto('ID do Pixel da Meta', 'meta', 25)}
            {texto('ID de medição do GA4', 'ga4', 32, 'G-XXXXXXXX')}
            {texto('ID do Google Ads', 'ads', 32, 'AW-123456789')}
            {texto('Rótulo de conversão do clique no Google Ads', 'conversao', 80)}
          </fieldset>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button className={botao} disabled={salvar.isPending}>Salvar rascunho</button>
          <button className={botao + ' bg-primary text-primary-foreground'} value="publicar" disabled={salvar.isPending || (!!conteudo.plano && !planos)}>Publicar</button>
          {publicada && <>
            <a className="text-sm underline" href={caminhoCampanha(slug)} target="_blank" rel="noreferrer">Abrir página publicada</a>
            <button type="button" className={botao} disabled={salvar.isPending} onClick={() => {
              setErro('')
              setMensagem('')
              salvar.mutate({ acao: 'retirar', dados: conteudo })
            }}>Retirar do ar</button>
          </>}
          {existente && <button type="button" className={botao + ' text-destructive'} disabled={salvar.isPending} onClick={() => {
            if (!window.confirm(`Excluir a campanha “${slug}”, incluindo a página publicada?`)) return
            setErro('')
            setMensagem('')
            salvar.mutate({ acao: 'excluir', dados: conteudo })
          }}>Excluir campanha</button>}
        </div>
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        {existente && statusPublicacao.isError && <p role="alert">Não foi possível consultar a publicação. <button type="button" className="underline" onClick={() => void statusPublicacao.refetch()}>Tentar novamente</button></p>}
        {mensagem && <p role="status" className="text-sm">{mensagem}</p>}
      </form>
      {publicada && <LinkRastreavel key={slug} slug={slug} />}
      {previa && <section className="space-y-4 rounded-xl border p-4" aria-label="Prévia privada da campanha">
        <label className="block text-sm font-medium">Largura da prévia
          <select className={campo} value={largura} onChange={e => setLargura(e.target.value)}>
            <option value="100%">Desktop</option><option value="768px">Tablet</option><option value="390px">Celular</option>
          </select>
        </label>
        <div className="mx-auto max-w-full overflow-hidden rounded-xl" style={{ width: largura }}>
          <Oferta slug={slug} campanha={conteudo} previa />
        </div>
      </section>}
      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer font-semibold">Como publicar uma campanha</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
          <li>Crie uma página ou aplique o modelo VSL. Informe o vídeo hospedado e selecione o plano e a cobrança.</li>
          <li>Edite e reorganize as seções. Abra a prévia para revisar o conteúdo antes de publicar.</li>
          <li>No quadro Medição opcional, informe o ID do Meta Pixel, a propriedade GA4 ou o ID e rótulo da conversão do Google Ads. Use uma conversão de clique de checkout.</li>
          <li>Publique e abra a página pelo link exibido. Para identificar a origem, acrescente UTMs ao endereço compartilhado.</li>
        </ol>
      </details>
    </section>
  )
}
