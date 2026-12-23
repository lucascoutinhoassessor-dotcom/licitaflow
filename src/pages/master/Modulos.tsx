import { Link } from 'react-router-dom'
import { useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Gavel, Globe, LayoutGrid, MapPinned, MousePointerClick, Search, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { consultarComLimite } from '@/lib/conexao'
import { EtiquetaFuncionalidade } from '@/components/EtiquetaFuncionalidade'
import { etiquetaValida, type EtiquetaFuncionalidade as TipoEtiqueta } from '@/lib/etiquetasFuncionalidades'
import { supabase, mensagemErro } from '@/lib/supabase'
import { AREA_MERCADOS, CATALOGO_MODULOS, type ModuloCatalogo } from '@/lib/modulos'
import { CATALOGO_FILTROS, CATALOGO_MODALIDADES } from '@/lib/filtrosLiberacao'
import { CATALOGO_PORTAIS } from '@/lib/portaisVisibilidade'
import { CATALOGO_RECURSOS } from '@/lib/recursos'
import { cn } from '@/lib/utils'
import { Abas, Aviso, Badge, Card, CabecalhoPagina, Carregando, Input, Select } from '@/components/ui'
import { ESTADOS, SeletorEstado, estadoPadraoDoItem, liberadoPara, useLiberacao, type OrgLiberacao as Org, type Registro } from '@/components/master/Liberacao'

/** Módulos do menu, botões de cada tela, filtros da tela Oportunidades e modalidades. */
const ITENS_FIXOS: ModuloCatalogo[] = [
  ...CATALOGO_MODULOS.filter((m) => m.id !== 'mercados'),
  ...CATALOGO_RECURSOS.map((r) => ({ id: r.id, rotulo: r.rotulo, descricao: r.descricao, grupo: `Funções · ${r.tela}`, icone: MousePointerClick })),
  ...CATALOGO_FILTROS.map((f) => ({ id: f.id, rotulo: f.rotulo, descricao: f.descricao, grupo: 'Filtros de Oportunidades', icone: SlidersHorizontal })),
  ...CATALOGO_PORTAIS.map(p => ({ id: p.id, rotulo: p.rotulo, grupo: 'Oportunidades · Portais de compras', icone: Globe, descricao: 'Controla a opção de filtro, o atalho e a presença na busca. Não apaga editais nem interrompe a coleta.' })),
  ...CATALOGO_MODALIDADES.map((m) => ({ id: m.id, rotulo: m.rotulo, descricao: 'Editais desta modalidade em Oportunidades. "Plano/cliente" libera só para os planos e clientes escolhidos (pacotes).', grupo: 'Modalidades de licitação', icone: Gavel })),
]

const normalizarBusca = (texto: string) => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

function FiltrosFuncionalidades({ categorias, categoria, filtro, aoCategoria, aoFiltro }: {
  categorias: string[]; categoria: string; filtro: string
  aoCategoria: (valor: string) => void; aoFiltro: (valor: string) => void
}) {
  return <>
    <label className="min-w-0 space-y-1 text-sm"><span className="font-medium">Categoria</span>
      <Select value={categoria} onChange={(e) => aoCategoria(e.target.value)}>
        <option value="">Todas as categorias</option>
        {categorias.map((grupo) => <option key={grupo} value={grupo}>{grupo}</option>)}
      </Select>
    </label>
    <label className="min-w-0 space-y-1 text-sm"><span className="font-medium">Procurar funcionalidade</span>
      <span className="relative block"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder="Ex.: Radar ou proposta" value={filtro} onChange={(e) => aoFiltro(e.target.value)} />
      </span>
    </label>
  </>
}

export default function Modulos() {
  const q = useQuery({ queryKey: ['admin-modulos'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_modulos'); if (error) throw error; return (data ?? {}) as Record<string, Registro>
  }, retry: false })
  // Cada mercado especializado também é uma funcionalidade ("mercado-<id>"), com as mesmas opções.
  const mercados = useQuery({ queryKey: ['admin-mercados'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_mercados'); if (error) throw error; return data as { modulos: { id: string; nome: string; descricao: string }[] }
  }, retry: false })
  const ITENS = useMemo<ModuloCatalogo[]>(() => [...ITENS_FIXOS, AREA_MERCADOS, ...(mercados.data?.modulos ?? []).map((m) => ({ id: `mercado-${m.id}`, rotulo: m.nome,
    descricao: `${m.descricao ? m.descricao + ' ' : ''}Em "Plano/cliente", os demais clientes veem na vitrine e podem contratar.`, grupo: 'Mercados especializados', icone: MapPinned }))], [mercados.data])
  const lib = useLiberacao(q.data)
  const qc = useQueryClient()
  const salvarEtiqueta = useMutation({
    mutationFn: async ({ id, etiqueta }: { id: string; etiqueta: TipoEtiqueta | null }) => {
      // Liberada por padrão e nunca salva: grava o mesmo estado atual, porque a etiqueta precisa do registro.
      if (!q.data?.[id]) {
        if (!etiqueta || estadoPadraoDoItem(id) !== 'liberado') return
        const { error } = await consultarComLimite(signal =>
          supabase.rpc('admin_salvar_modulo', { p_id: id, p_estado: 'liberado', p_orgs: [] }).abortSignal(signal))
        if (error) throw error
      }
      const { error } = await consultarComLimite(signal =>
        supabase.rpc('admin_salvar_etiqueta_funcionalidade', { p_id: id, p_etiqueta: etiqueta }).abortSignal(signal))
      if (error) throw error
    },
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['admin-modulos'] }), qc.invalidateQueries({ queryKey: ['modulos-org'] }), qc.invalidateQueries({ queryKey: ['etiquetas-org'] })])
      toast.success('Etiqueta atualizada. As permissões não foram alteradas.')
    },
    onError: erro => toast.error(mensagemErro(erro)),
  })
  const [visao, setVisao] = useState<'funcionalidades' | 'cliente'>('funcionalidades')
  const [filtro, setFiltro] = useState('')
  const [categoria, setCategoria] = useState('')

  const grupos = useMemo(() => {
    const m = new Map<string, ModuloCatalogo[]>()
    for (const mod of ITENS) {
      const grupo = m.get(mod.grupo)
      if (grupo) grupo.push(mod)
      else m.set(mod.grupo, [mod])
    }
    return [...m.entries()]
  }, [ITENS])
  const categorias = useMemo(() => grupos.map(([grupo]) => grupo).sort((a, b) => a.localeCompare(b, 'pt-BR')), [grupos])
  const gruposVisiveis = useMemo(() => {
    const busca = normalizarBusca(filtro)
    return grupos
      .filter(([grupo]) => !categoria || categoria === grupo)
      .map(([grupo, mods]) => [grupo, busca
        ? mods.filter((m) => normalizarBusca(`${m.rotulo} ${m.descricao ?? ''} ${grupo}`).includes(busca))
        : mods] as const)
      .filter(([, mods]) => mods.length > 0)
  }, [grupos, categoria, filtro])
  const etiquetasNoBanco = Object.values(q.data ?? {}).some((r) => Object.prototype.hasOwnProperty.call(r, 'etiqueta'))
  const contagem = (e: string) => ITENS.filter((m) => lib.estado(m.id) === e).length
  const filtros = <FiltrosFuncionalidades categorias={categorias} categoria={categoria} filtro={filtro} aoCategoria={setCategoria} aoFiltro={setFiltro} />
  const semResultados = !gruposVisiveis.length && <Card className="p-4 text-sm text-muted-foreground">
    <p role="status">Nenhuma funcionalidade encontrada com esses filtros.</p>
    <button type="button" className="mt-2 min-h-10 rounded-lg font-medium text-primary underline underline-offset-4" onClick={() => { setCategoria(''); setFiltro('') }}>Limpar filtros</button>
  </Card>

  return <>
    <CabecalhoPagina titulo="Funcionalidades" descricao="Controle módulos inteiros ou ajuste as funções de cada área uma por uma. Escolha se a liberação vale para todos, para planos ou para clientes específicos." />
    <Card className="mb-4 p-4 text-sm text-muted-foreground"><strong className="text-foreground">Central no WhatsApp:</strong> liberar Agentes de IA por plano ou cliente não ativa a Central em nenhum grupo. Consulte os cadastros em <Link className="font-semibold text-primary underline" to="/master/whatsapp#central-por-grupo">WhatsApp e grupos</Link>.</Card>
    {q.isLoading && <Carregando />}
    {q.isError && <Aviso>{mensagemErro(q.error)} — aplique a migração de funcionalidades.</Aviso>}
    {q.data && <>
      <Abas<'funcionalidades' | 'cliente'> atual={visao} aoTrocar={setVisao} abas={[{ id: 'funcionalidades', rotulo: 'Por funcionalidade' }, { id: 'cliente', rotulo: 'Por cliente' }]} />
      {visao === 'cliente' ? <PorCliente itens={ITENS} grupos={gruposVisiveis} filtros={filtros} semResultados={semResultados} registros={q.data} orgs={lib.orgs.data ?? []} carregandoOrgs={lib.orgs.isLoading} nomePlano={lib.nomePlano} ocupado={lib.ocupado} alternar={lib.porCliente} /> : <>
      <div className="mb-4 grid max-w-3xl gap-3 sm:grid-cols-2">{filtros}</div>
      <p className="mb-4 text-sm text-muted-foreground">Ocultar uma função não muda as outras. Se o módulo inteiro estiver oculto, as funções dele ficam indisponíveis até reabrir o módulo.</p>
      <div className="mb-5 flex flex-wrap gap-2">{ESTADOS.map((e) => <Badge key={e.id} cor={e.id === 'liberado' ? 'verde' : e.id === 'teste' ? 'azul' : e.id === 'em_breve' ? 'amarelo' : 'neutro'}>{e.rotulo}: {contagem(e.id)}</Badge>)}</div>
      {semResultados}
      <div className="space-y-6">{gruposVisiveis.map(([grupo, mods]) => <section key={grupo}>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{grupo}</h2>
        <Card className="divide-y">{mods.map((mod) => {
          const atual = lib.estado(mod.id)
          const registro = q.data[mod.id]
          const etiquetaDisponivel = (registro ? Object.prototype.hasOwnProperty.call(registro, 'etiqueta') : etiquetasNoBanco)
            && (atual === 'liberado' || atual === 'teste')
          return <div key={mod.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-1 gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted"><mod.icone className="h-4 w-4" /></div>
              <div className="min-w-0">
                <p className="font-medium">{mod.rotulo}{etiquetaDisponivel && <EtiquetaFuncionalidade tipo={registro?.etiqueta ?? undefined} className="ml-2" />}{!registro && <Badge className="ml-2">Sem configuração</Badge>}</p>
                {mod.descricao && <p className="line-clamp-2 text-sm text-muted-foreground">{mod.descricao}</p>}
                {atual === 'teste' && <button className="mt-1 text-left text-xs text-sky-600 hover:underline dark:text-sky-300" onClick={() => lib.abrirTeste(mod)}>{lib.resumo(mod.id)} · alterar</button>}
              </div>
            </div>
            {etiquetaDisponivel && <label className="space-y-1 text-xs font-medium">
              <span>Etiqueta para clientes</span>
              <Select aria-label={`Etiqueta de ${mod.rotulo}`} value={registro?.etiqueta ?? ''} disabled={salvarEtiqueta.isPending || !!lib.ocupado}
                onChange={e => salvarEtiqueta.mutate({ id: mod.id, etiqueta: etiquetaValida(e.target.value) ? e.target.value : null })}>
                <option value="">Sem etiqueta</option><option value="beta">Beta</option><option value="novo">Novo</option>
              </Select>
            </label>}
            <SeletorEstado item={mod} atual={atual} disabled={lib.ocupado === mod.id} aoEscolher={(e) => lib.salvar(mod, e)} />
          </div>
        })}</Card>
      </section>)}</div>
      <p className="mt-6 text-xs text-muted-foreground">"Plano/cliente": libera para os planos marcados (o que o cliente paga) e para clientes escolhidos um a um (ex.: pagou à parte). Use a aba "Por cliente" para ajustar as regras que já foram configuradas. Se uma função ainda estiver liberada por padrão, configure os planos ou clientes na aba "Por funcionalidade". Ocultar atalhos não apaga dados nem cancela rotinas agendadas. Módulos novos chegam ocultos: só aparecem para os clientes quando você liberar aqui. Painel, empresas, equipe, plano, cobranças, avisos, suporte e configurações ficam sempre disponíveis. Ocultar um módulo esconde o menu e bloqueia a abertura pelo endereço; os dados do cliente não são apagados. Botão oculto some da tela (em breve aparece desativado). Filtro oculto some da busca e não é aplicado; em breve aparece desativado. Modalidade oculta some da escolha e os editais dela não aparecem para o cliente. A área Mercados especializados controla a entrada do menu do usuário e a abertura da área inteira. Mercado liberado abre para todos sem pagar à parte; em "Plano/cliente" abre para os escolhidos e os demais podem contratar na vitrine; em breve aparece na vitrine sem abrir.</p>
    </>}
    </>}
    {lib.modal}
  </>
}

/** Visão por cliente: tudo o que um cliente pode usar, com liga/desliga em um clique. */
function PorCliente({ itens, grupos, filtros, semResultados, registros, orgs, carregandoOrgs, nomePlano, ocupado, alternar }: {
  grupos: ReadonlyArray<readonly [string, ModuloCatalogo[]]>; filtros: ReactNode; semResultados: ReactNode
  itens: ModuloCatalogo[]; registros: Record<string, Registro>; orgs: Org[]; carregandoOrgs: boolean; nomePlano: (id: string) => string
  ocupado: string; alternar: (m: ModuloCatalogo, org: Org, liberar: boolean) => void
}) {
  const [id, setId] = useState('')
  const org = orgs.find((o) => o.id === id)
  const ordenadas = [...orgs].sort((a, b) => a.nome.localeCompare(b.nome))
  const abertas = org ? itens.filter((m) => liberadoPara(registros[m.id], org, m.id)).length : 0
  return <div className="space-y-4">
    <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <label className="min-w-0 space-y-1 text-sm sm:col-span-2 lg:col-span-1"><span className="font-medium">Cliente</span>
        <Select value={id} onChange={(e) => setId(e.target.value)} aria-label="Cliente" disabled={carregandoOrgs}>
          <option value="">{carregandoOrgs ? 'Carregando clientes…' : 'Escolha o cliente'}</option>
          {ordenadas.map((o) => <option key={o.id} value={o.id}>{o.nome}{o.dono_email ? ` · ${o.dono_email}` : ''}</option>)}
        </Select></label>
      {filtros}
    </Card>
    {!org ? <Card className="flex items-center gap-3 p-6 text-sm text-muted-foreground"><Building2 className="h-5 w-5" />Escolha um cliente para ver e mudar tudo o que ele pode usar.</Card> : <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge cor="azul">Plano: {nomePlano(org.plano)}</Badge>
        <Badge cor="verde">{abertas} de {itens.length} liberadas</Badge>
        <span className="text-xs text-muted-foreground">Ligar aqui libera só para este cliente; desligar bloqueia só ele (os demais continuam como estão).</span>
      </div>
      {semResultados}
      {grupos.map(([grupo, mods]) => <section key={grupo}>
        <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><LayoutGrid className="h-3.5 w-3.5" />{grupo}</h2>
        <Card className="divide-y">{mods.map((m) => {
          const reg = registros[m.id], ligado = liberadoPara(reg, org, m.id)
          const precisaConfigurar = !reg && estadoPadraoDoItem(m.id) === 'liberado'
          const motivo = !reg ? precisaConfigurar ? 'liberado por padrão · personalize em Por funcionalidade' : 'oculto para todos' : reg.estado === 'liberado' ? 'liberado para todos' : reg.estado === 'em_breve' ? 'em breve para todos' : reg.estado === 'oculto' ? 'oculto para todos'
            : reg.orgs_teste.includes(org.id) ? 'liberado para este cliente' : (reg.planos ?? []).includes(org.plano) ? `incluso no plano ${nomePlano(org.plano)}` : 'fora do plano dele'
          return <div key={m.id} className="flex items-center gap-3 p-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted"><m.icone className="h-4 w-4" /></div>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{m.rotulo}</p><p className="text-xs text-muted-foreground">{motivo}</p></div>
            <button type="button" role="switch" aria-checked={ligado} aria-label={`${m.rotulo} para ${org.nome}`} disabled={ocupado === m.id || precisaConfigurar} title={precisaConfigurar ? 'Configure os planos e clientes na aba Por funcionalidade' : undefined}
              onClick={() => alternar(m, org, !ligado)}
              className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50', ligado ? 'bg-emerald-500' : 'bg-muted-foreground/30')}>
              <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', ligado ? 'left-[22px]' : 'left-0.5')} />
            </button>
          </div>
        })}</Card>
      </section>)}
    </>}
  </div>
}
