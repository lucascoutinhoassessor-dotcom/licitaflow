import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Building2, Eye, EyeOff, FlaskConical, Gavel, Hourglass, LayoutGrid, MousePointerClick, Search, SlidersHorizontal } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { CATALOGO_MODULOS, type EstadoModulo, type ModuloCatalogo } from '@/lib/modulos'
import { CATALOGO_FILTROS, CATALOGO_MODALIDADES } from '@/lib/filtrosLiberacao'
import { CATALOGO_RECURSOS } from '@/lib/recursos'
import { cn } from '@/lib/utils'
import { Abas, Aviso, Badge, Button, CabecalhoPagina, Card, Carregando, Input, Modal, Select } from '@/components/ui'

interface Registro { estado: EstadoModulo; orgs_teste: string[]; planos?: string[]; updated_at: string }
interface Org { id: string; nome: string; dono_email: string | null; plano: string }
interface Plano { id: string; nome: string; ativo: boolean }

/** A funcionalidade está aberta para este cliente? (mesma regra do banco: public.modulo_liberado) */
function liberadoPara(reg: Registro | undefined, org: Pick<Org, 'id' | 'plano'>): boolean {
  if (!reg) return false
  if (reg.estado === 'liberado') return true
  return reg.estado === 'teste' && (reg.orgs_teste.includes(org.id) || (reg.planos ?? []).includes(org.plano))
}
const ESTADOS: { id: EstadoModulo; rotulo: string; ajuda: string; icone: typeof Eye; cor: string }[] = [
  { id: 'liberado', rotulo: 'Liberado', ajuda: 'Todos os clientes veem e usam', icone: Eye, cor: 'border-emerald-500/60 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' },
  { id: 'teste', rotulo: 'Plano/cliente', ajuda: 'Só os planos e clientes escolhidos (o que cada um paga)', icone: FlaskConical, cor: 'border-sky-500/60 bg-sky-500/10 text-sky-600 dark:text-sky-300' },
  { id: 'em_breve', rotulo: 'Em breve', ajuda: 'Aparece no menu, sem abrir', icone: Hourglass, cor: 'border-amber-500/60 bg-amber-500/10 text-amber-600 dark:text-amber-300' },
  { id: 'oculto', rotulo: 'Oculto', ajuda: 'Ninguém vê no menu', icone: EyeOff, cor: 'border-zinc-500/60 bg-zinc-500/10 text-zinc-600 dark:text-zinc-300' },
]

/** Módulos do menu, botões de cada tela, filtros da tela Oportunidades e modalidades. */
const ITENS: ModuloCatalogo[] = [
  ...CATALOGO_MODULOS,
  ...CATALOGO_RECURSOS.map((r) => ({ id: r.id, rotulo: r.rotulo, descricao: r.descricao, grupo: `Botões · ${r.tela}`, icone: MousePointerClick })),
  ...CATALOGO_FILTROS.map((f) => ({ id: f.id, rotulo: f.rotulo, descricao: f.descricao, grupo: 'Filtros de Oportunidades', icone: SlidersHorizontal })),
  ...CATALOGO_MODALIDADES.map((m) => ({ id: m.id, rotulo: m.rotulo, descricao: 'Editais desta modalidade em Oportunidades. "Em teste" libera só para os clientes escolhidos (pacotes).', grupo: 'Modalidades de licitação', icone: Gavel })),
]

export default function Modulos() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-modulos'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_modulos'); if (error) throw error; return (data ?? {}) as Record<string, Registro>
  }, retry: false })
  const orgs = useQuery({ queryKey: ['admin-orgs'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_organizacoes'); if (error) throw error; return data as Org[]
  } })
  const planos = useQuery({ queryKey: ['admin-planos-lista'], queryFn: async () => {
    const { data, error } = await supabase.from('plataforma_planos').select('id,nome,ativo').order('mensal_centavos'); if (error) throw error
    return (data ?? []).filter((p) => !['trial', 'cancelado'].includes(p.id)) as Plano[]
  } })
  const [ocupado, setOcupado] = useState('')
  const [teste, setTeste] = useState<{ modulo: ModuloCatalogo; orgs: string[]; planos: string[] } | null>(null)
  const [busca, setBusca] = useState('')
  const [visao, setVisao] = useState<'funcionalidades' | 'cliente'>('funcionalidades')
  const [filtro, setFiltro] = useState('')

  const grupos = useMemo(() => {
    const m = new Map<string, ModuloCatalogo[]>()
    for (const mod of ITENS) m.set(mod.grupo, [...(m.get(mod.grupo) ?? []), mod])
    return [...m.entries()]
  }, [])
  const estado = (id: string): EstadoModulo => q.data?.[id]?.estado ?? 'oculto'
  const contagem = (e: EstadoModulo) => ITENS.filter((m) => estado(m.id) === e).length

  async function salvar(mod: ModuloCatalogo, novo: EstadoModulo, orgsTeste?: string[], planosEscolhidos?: string[]) {
    const atual = estado(mod.id)
    if (novo === 'teste' && !orgsTeste) { setTeste({ modulo: mod, orgs: q.data?.[mod.id]?.orgs_teste ?? [], planos: q.data?.[mod.id]?.planos ?? [] }); return }
    if (novo === 'liberado' && atual !== 'liberado' && !confirm(`Liberar "${mod.rotulo}" para todos os clientes agora?`)) return
    if (novo === 'oculto' && atual === 'liberado' && !confirm(`Ocultar "${mod.rotulo}"? Os clientes deixam de ver e de abrir este módulo (os dados continuam guardados).`)) return
    setOcupado(mod.id)
    try {
      const { error } = await supabase.rpc('admin_salvar_modulo', { p_id: mod.id, p_estado: novo, p_orgs: orgsTeste ?? q.data?.[mod.id]?.orgs_teste ?? [], // Só manda os planos quando há o que gravar ou apagar (o banco antigo não conhece p_planos).
        ...(planosEscolhidos && (planosEscolhidos.length || q.data?.[mod.id]?.planos?.length) ? { p_planos: planosEscolhidos } : {}) })
      if (error) throw error
      await Promise.all([qc.invalidateQueries({ queryKey: ['admin-modulos'] }), qc.invalidateQueries({ queryKey: ['modulos-org'] })])
      toast.success(`${mod.rotulo}: ${ESTADOS.find((e) => e.id === novo)!.rotulo.toLowerCase()}.`)
      setTeste(null)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado('') }
  }

  async function porCliente(mod: ModuloCatalogo, org: Org, liberar: boolean) {
    setOcupado(mod.id)
    try {
      const { error } = await supabase.rpc('admin_modulo_cliente', { p_id: mod.id, p_org: org.id, p_liberar: liberar })
      if (error) throw error
      await Promise.all([qc.invalidateQueries({ queryKey: ['admin-modulos'] }), qc.invalidateQueries({ queryKey: ['modulos-org'] })])
      toast.success(`${mod.rotulo}: ${liberar ? 'liberado' : 'bloqueado'} para ${org.nome}.`)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado('') }
  }
  const nomePlano = (id: string) => planos.data?.find((p) => p.id === id)?.nome ?? id
  const nomeOrg = (id: string) => orgs.data?.find((o) => o.id === id)?.nome ?? 'Organização removida'
  const orgsFiltradas = (orgs.data ?? []).filter((o) => !busca.trim() || `${o.nome} ${o.dono_email ?? ''}`.toLowerCase().includes(busca.trim().toLowerCase()))

  return <>
    <CabecalhoPagina titulo="Funcionalidades" descricao="Escolha o que cada cliente vê no LicitaForce. Libere um módulo, um botão ou um filtro para todos quando estiver pronto, ou teste antes com organizações escolhidas (inclusive a sua)." />
    {q.isLoading && <Carregando />}
    {q.isError && <Aviso>{mensagemErro(q.error)} — aplique a migração de funcionalidades.</Aviso>}
    {q.data && <>
      <Abas<'funcionalidades' | 'cliente'> atual={visao} aoTrocar={setVisao} abas={[{ id: 'funcionalidades', rotulo: 'Por funcionalidade' }, { id: 'cliente', rotulo: 'Por cliente' }]} />
      {visao === 'cliente' ? <PorCliente itens={ITENS} registros={q.data} orgs={orgs.data ?? []} carregandoOrgs={orgs.isLoading} nomePlano={nomePlano} ocupado={ocupado} alternar={porCliente} /> : <>
      <div className="relative mb-4 max-w-md"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Procurar funcionalidade" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Procurar funcionalidade" /></div>
      <div className="mb-5 flex flex-wrap gap-2">{ESTADOS.map((e) => <Badge key={e.id} cor={e.id === 'liberado' ? 'verde' : e.id === 'teste' ? 'azul' : e.id === 'em_breve' ? 'amarelo' : 'neutro'}>{e.rotulo}: {contagem(e.id)}</Badge>)}</div>
      <div className="space-y-6">{grupos.map(([grupo, todos]) => [grupo, todos.filter((m) => !filtro.trim() || `${m.rotulo} ${m.descricao ?? ''} ${grupo}`.toLowerCase().includes(filtro.trim().toLowerCase()))] as const).filter(([, mods]) => mods.length).map(([grupo, mods]) => <section key={grupo}>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{grupo}</h2>
        <Card className="divide-y">{mods.map((mod) => {
          const atual = estado(mod.id)
          const orgsTeste = q.data?.[mod.id]?.orgs_teste ?? [], planosMod = q.data?.[mod.id]?.planos ?? []
          return <div key={mod.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-1 gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted"><mod.icone className="h-4 w-4" /></div>
              <div className="min-w-0">
                <p className="font-medium">{mod.rotulo}{!q.data?.[mod.id] && <Badge cor="azul" className="ml-2">Novo</Badge>}</p>
                {mod.descricao && <p className="line-clamp-2 text-sm text-muted-foreground">{mod.descricao}</p>}
                {atual === 'teste' && <button className="mt-1 text-left text-xs text-sky-600 hover:underline dark:text-sky-300" onClick={() => setTeste({ modulo: mod, orgs: orgsTeste, planos: planosMod })}>
                  {planosMod.length ? `Planos: ${planosMod.map(nomePlano).join(', ')}` : 'Nenhum plano'}{orgsTeste.length ? ` · clientes: ${orgsTeste.length > 3 ? `${orgsTeste.slice(0, 3).map(nomeOrg).join(', ')} e mais ${orgsTeste.length - 3}` : orgsTeste.map(nomeOrg).join(', ')}` : ''} · alterar</button>}
              </div>
            </div>
            <div role="radiogroup" aria-label={`Estado de ${mod.rotulo}`} className="grid shrink-0 grid-cols-2 gap-1.5 sm:grid-cols-4">
              {ESTADOS.map((e) => <button key={e.id} type="button" role="radio" aria-checked={atual === e.id} title={e.ajuda} disabled={ocupado === mod.id}
                onClick={() => (e.id !== atual || e.id === 'teste') && salvar(mod, e.id)}
                className={cn('inline-flex h-9 items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors disabled:opacity-50',
                  atual === e.id ? e.cor : 'border-border text-muted-foreground hover:bg-muted')}>
                <e.icone className="h-3.5 w-3.5" />{e.rotulo}
              </button>)}
            </div>
          </div>
        })}</Card>
      </section>)}</div>
      <p className="mt-6 text-xs text-muted-foreground">"Plano/cliente": libera para os planos marcados (o que o cliente paga) e para clientes escolhidos um a um (ex.: pagou à parte). Use a aba "Por cliente" para ligar e desligar tudo de um cliente. Módulos novos chegam ocultos: só aparecem para os clientes quando você liberar aqui. Painel, empresas, equipe, plano, cobranças, avisos, suporte e configurações ficam sempre disponíveis. Ocultar um módulo esconde o menu e bloqueia a abertura pelo endereço; os dados do cliente não são apagados. Botão oculto some da tela (em breve aparece desativado). Filtro oculto some da busca e não é aplicado; em breve aparece desativado. Modalidade oculta some da escolha e os editais dela não aparecem para o cliente.</p>
    </>}
    </>}

    <Modal aberto={!!teste} aoFechar={() => { if (!ocupado) setTeste(null) }} titulo={`Quem pode usar "${teste?.modulo.rotulo ?? ''}"?`}>
      {teste && <div className="space-y-4">
        <div>
          <p className="mb-2 text-sm font-medium">Planos que incluem (o que o cliente paga)</p>
          <div className="flex flex-wrap gap-2">{(planos.data ?? []).map((p) => {
            const marcado = teste.planos.includes(p.id)
            return <button key={p.id} type="button" aria-pressed={marcado} onClick={() => setTeste({ ...teste, planos: marcado ? teste.planos.filter((x) => x !== p.id) : [...teste.planos, p.id] })}
              className={cn('rounded-full border px-3 py-1.5 text-sm transition-colors', marcado ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}>{p.nome}{!p.ativo && ' (inativo)'}</button>
          })}</div>
        </div>
        <p className="text-sm font-medium">E também estes clientes (liberação avulsa ou teste)</p>
        <Input placeholder="Buscar organização ou e-mail" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar organização" />
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
          {orgs.isLoading && <Carregando />}
          {orgsFiltradas.map((o) => <label key={o.id} className="flex cursor-pointer items-center gap-3 rounded px-2 py-2 hover:bg-muted">
            <input type="checkbox" checked={teste.orgs.includes(o.id)} onChange={(e) => setTeste({ ...teste, orgs: e.target.checked ? [...teste.orgs, o.id] : teste.orgs.filter((x) => x !== o.id) })} />
            <span className="min-w-0"><span className="block truncate text-sm font-medium">{o.nome}</span><span className="block truncate text-xs text-muted-foreground">{o.dono_email}</span></span>
          </label>)}
          {!orgs.isLoading && !orgsFiltradas.length && <p className="p-2 text-sm text-muted-foreground">Nenhuma organização encontrada.</p>}
        </div>
        <Button carregando={ocupado === teste.modulo.id} disabled={!teste.orgs.length && !teste.planos.length} onClick={() => salvar(teste.modulo, 'teste', teste.orgs, teste.planos)}>Salvar: {teste.planos.length} plano(s) e {teste.orgs.length} cliente(s)</Button>
      </div>}
    </Modal>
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
  const abertas = org ? itens.filter((m) => liberadoPara(registros[m.id], org)).length : 0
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
          const reg = registros[m.id], ligado = liberadoPara(reg, org)
          const motivo = !reg ? 'oculto para todos' : reg.estado === 'liberado' ? 'liberado para todos' : reg.estado === 'em_breve' ? 'em breve para todos' : reg.estado === 'oculto' ? 'oculto para todos'
            : reg.orgs_teste.includes(org.id) ? 'liberado para este cliente' : (reg.planos ?? []).includes(org.plano) ? `incluso no plano ${nomePlano(org.plano)}` : 'fora do plano dele'
          return <div key={m.id} className="flex items-center gap-3 p-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted"><m.icone className="h-4 w-4" /></div>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{m.rotulo}</p><p className="text-xs text-muted-foreground">{motivo}</p></div>
            <button type="button" role="switch" aria-checked={ligado} aria-label={`${m.rotulo} para ${org.nome}`} disabled={ocupado === m.id}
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
