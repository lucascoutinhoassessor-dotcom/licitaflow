import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building2, Gavel, LayoutGrid, MapPinned, MousePointerClick, Search, SlidersHorizontal } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { AREA_MERCADOS, CATALOGO_MODULOS, type ModuloCatalogo } from '@/lib/modulos'
import { CATALOGO_FILTROS, CATALOGO_MODALIDADES } from '@/lib/filtrosLiberacao'
import { CATALOGO_RECURSOS } from '@/lib/recursos'
import { RECURSOS_PREGAO_PORTAIS } from '@/lib/recursosPregaoPortais'
import { cn } from '@/lib/utils'
import { Abas, Aviso, Badge, Card, CabecalhoPagina, Carregando, Input, Select } from '@/components/ui'
import { ESTADOS, SeletorEstado, estadoPadraoDoItem, liberadoPara, useLiberacao, type OrgLiberacao as Org, type Registro } from '@/components/master/Liberacao'

/** Módulos do menu, botões de cada tela, filtros da tela Oportunidades e modalidades. */
const ITENS_FIXOS: ModuloCatalogo[] = [
  ...CATALOGO_MODULOS.filter((m) => m.id !== 'mercados'),
  ...CATALOGO_RECURSOS.map((r) => ({ id: r.id, rotulo: r.rotulo, descricao: r.descricao, grupo: `Funções · ${r.tela}`, icone: MousePointerClick })),
  ...CATALOGO_FILTROS.map((f) => ({ id: f.id, rotulo: f.rotulo, descricao: f.descricao, grupo: 'Filtros de Oportunidades', icone: SlidersHorizontal })),
  ...CATALOGO_MODALIDADES.map((m) => ({ id: m.id, rotulo: m.rotulo, descricao: 'Editais desta modalidade em Oportunidades. "Plano/cliente" libera só para os planos e clientes escolhidos (pacotes).', grupo: 'Modalidades de licitação', icone: Gavel })),
]

export default function Modulos() {
  const q = useQuery({ queryKey: ['admin-modulos'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_modulos'); if (error) throw error; return (data ?? {}) as Record<string, Registro>
  }, retry: false })
  // Cada mercado especializado também é uma funcionalidade ("mercado-<id>"), com as mesmas opções.
  const mercados = useQuery({ queryKey: ['admin-mercados'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_mercados'); if (error) throw error; return data as { modulos: { id: string; nome: string; descricao: string }[] }
  }, retry: false })
  const ITENS = useMemo<ModuloCatalogo[]>(() => [...ITENS_FIXOS,
    // Não ofereça controles comerciais sem os registros da migração que também aplica as regras no servidor.
    ...RECURSOS_PREGAO_PORTAIS.filter((r) => !!q.data?.[r.id]).map((r) => ({
      id: r.id, rotulo: r.rotulo, descricao: r.descricao, grupo: 'Pregão ao Vivo · Portais', icone: MapPinned,
    })), AREA_MERCADOS, ...(mercados.data?.modulos ?? []).map((m) => ({ id: `mercado-${m.id}`, rotulo: m.nome,
    descricao: `${m.descricao ? m.descricao + ' ' : ''}Em "Plano/cliente", os demais clientes veem na vitrine e podem contratar.`, grupo: 'Mercados especializados', icone: MapPinned }))], [mercados.data, q.data])
  const lib = useLiberacao(q.data)
  const [visao, setVisao] = useState<'funcionalidades' | 'cliente'>('funcionalidades')
  const [filtro, setFiltro] = useState('')

  const grupos = useMemo(() => {
    const m = new Map<string, ModuloCatalogo[]>()
    for (const mod of ITENS) m.set(mod.grupo, [...(m.get(mod.grupo) ?? []), mod])
    return [...m.entries()]
  }, [ITENS])
  const contagem = (e: string) => ITENS.filter((m) => lib.estado(m.id) === e).length

  return <>
    <CabecalhoPagina titulo="Funcionalidades" descricao="Controle módulos inteiros ou ajuste as funções de cada área uma por uma. Escolha se a liberação vale para todos, para planos ou para clientes específicos." />
    {q.isLoading && <Carregando />}
    {q.isError && <Aviso>{mensagemErro(q.error)} — aplique a migração de funcionalidades.</Aviso>}
    {q.data && <>
      <Abas<'funcionalidades' | 'cliente'> atual={visao} aoTrocar={setVisao} abas={[{ id: 'funcionalidades', rotulo: 'Por funcionalidade' }, { id: 'cliente', rotulo: 'Por cliente' }]} />
      {visao === 'cliente' ? <PorCliente itens={ITENS} registros={q.data} orgs={lib.orgs.data ?? []} carregandoOrgs={lib.orgs.isLoading} nomePlano={lib.nomePlano} ocupado={lib.ocupado} alternar={lib.porCliente} /> : <>
      <div className="relative mb-4 max-w-md"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Procurar funcionalidade" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Procurar funcionalidade" /></div>
      <p className="mb-4 text-sm text-muted-foreground">Ocultar uma função não muda as outras. Se o módulo inteiro estiver oculto, as funções dele ficam indisponíveis até reabrir o módulo.</p>
      <div className="mb-5 flex flex-wrap gap-2">{ESTADOS.map((e) => <Badge key={e.id} cor={e.id === 'liberado' ? 'verde' : e.id === 'teste' ? 'azul' : e.id === 'em_breve' ? 'amarelo' : 'neutro'}>{e.rotulo}: {contagem(e.id)}</Badge>)}</div>
      <div className="space-y-6">{grupos.map(([grupo, todos]) => [grupo, todos.filter((m) => !filtro.trim() || `${m.rotulo} ${m.descricao ?? ''} ${grupo}`.toLowerCase().includes(filtro.trim().toLowerCase()))] as const).filter(([, mods]) => mods.length).map(([grupo, mods]) => <section key={grupo}>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{grupo}</h2>
        <Card className="divide-y">{mods.map((mod) => {
          const atual = lib.estado(mod.id)
          return <div key={mod.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-1 gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted"><mod.icone className="h-4 w-4" /></div>
              <div className="min-w-0">
                <p className="font-medium">{mod.rotulo}{!q.data?.[mod.id] && <Badge cor="azul" className="ml-2">Novo</Badge>}</p>
                {mod.descricao && <p className="line-clamp-2 text-sm text-muted-foreground">{mod.descricao}</p>}
                {atual === 'teste' && <button className="mt-1 text-left text-xs text-sky-600 hover:underline dark:text-sky-300" onClick={() => lib.abrirTeste(mod)}>{lib.resumo(mod.id)} · alterar</button>}
              </div>
            </div>
            <SeletorEstado item={mod} atual={atual} disabled={lib.ocupado === mod.id} aoEscolher={(e) => lib.salvar(mod, e)} />
          </div>
        })}</Card>
      </section>)}</div>
      <p className="mt-6 text-xs text-muted-foreground">"Plano/cliente" (beta): libera para os planos marcados (o que o cliente paga) e para clientes escolhidos um a um (ex.: pagou à parte). Use a aba "Por cliente" para ajustar as regras que já foram configuradas. Se uma função ainda estiver liberada por padrão, configure os planos ou clientes na aba "Por funcionalidade". Ocultar atalhos não apaga dados nem cancela rotinas agendadas. Módulos novos chegam ocultos: só aparecem para os clientes quando você liberar aqui. Painel, empresas, equipe, plano, cobranças, avisos, suporte e configurações ficam sempre disponíveis. Ocultar um módulo esconde o menu e bloqueia a abertura pelo endereço; os dados do cliente não são apagados. Botão oculto some da tela (em breve aparece desativado). Filtro oculto some da busca e não é aplicado; em breve aparece desativado. Modalidade oculta some da escolha e os editais dela não aparecem para o cliente. A área Mercados especializados controla a entrada do menu do usuário e a abertura da área inteira. Mercado liberado abre para todos sem pagar à parte; em "Plano/cliente" abre para os escolhidos e os demais podem contratar na vitrine; em breve aparece na vitrine sem abrir.</p>
    </>}
    </>}
    {lib.modal}
  </>
}

/** Visão por cliente: tudo o que um cliente pode usar, com liga/desliga em um clique. */
function PorCliente({ itens, registros, orgs, carregandoOrgs, nomePlano, ocupado, alternar }: {
  itens: ModuloCatalogo[]; registros: Record<string, Registro>; orgs: Org[]; carregandoOrgs: boolean; nomePlano: (id: string) => string
  ocupado: string; alternar: (m: ModuloCatalogo, org: Org, liberar: boolean) => void
}) {
  const [id, setId] = useState(''), [filtro, setFiltro] = useState('')
  const org = orgs.find((o) => o.id === id)
  const ordenadas = [...orgs].sort((a, b) => a.nome.localeCompare(b.nome))
  const grupos = useMemo(() => {
    const m = new Map<string, ModuloCatalogo[]>()
    for (const x of itens) if (!filtro.trim() || `${x.rotulo} ${x.grupo}`.toLowerCase().includes(filtro.trim().toLowerCase())) m.set(x.grupo, [...(m.get(x.grupo) ?? []), x])
    return [...m.entries()]
  }, [itens, filtro])
  const abertas = org ? itens.filter((m) => liberadoPara(registros[m.id], org, m.id)).length : 0
  return <div className="space-y-4">
    <Card className="grid gap-3 p-4 sm:grid-cols-[1fr_1fr]">
      <label className="space-y-1 text-sm"><span className="font-medium">Cliente</span>
        <Select value={id} onChange={(e) => setId(e.target.value)} aria-label="Cliente" disabled={carregandoOrgs}>
          <option value="">{carregandoOrgs ? 'Carregando clientes…' : 'Escolha o cliente'}</option>
          {ordenadas.map((o) => <option key={o.id} value={o.id}>{o.nome}{o.dono_email ? ` · ${o.dono_email}` : ''}</option>)}
        </Select></label>
      <label className="space-y-1 text-sm"><span className="font-medium">Procurar</span><Input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Funcionalidade" /></label>
    </Card>
    {!org ? <Card className="flex items-center gap-3 p-6 text-sm text-muted-foreground"><Building2 className="h-5 w-5" />Escolha um cliente para ver e mudar tudo o que ele pode usar.</Card> : <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge cor="azul">Plano: {nomePlano(org.plano)}</Badge>
        <Badge cor="verde">{abertas} de {itens.length} liberadas</Badge>
        <span className="text-xs text-muted-foreground">Ligar aqui libera só para este cliente; desligar bloqueia só ele (os demais continuam como estão).</span>
      </div>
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
