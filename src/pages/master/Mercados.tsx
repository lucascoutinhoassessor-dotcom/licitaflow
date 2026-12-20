import { useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Circle, Database, Eye, EyeOff, Landmark, Package, Pencil, Plus, RefreshCw, ShoppingCart, Store, Users } from 'lucide-react'
import { toast } from 'sonner'
import { supabase, mensagemErro } from '@/lib/supabase'
import { consultarComLimite } from '@/lib/conexao'
import { Abas, Aviso, Badge, Button, CabecalhoPagina, Campo, Card, Carregando, Input, Modal, Select } from '@/components/ui'
import { formatarDataHora, formatarMoeda } from '@/lib/format'
import { provedor } from '@/lib/mercados'
import { BuscaMercado } from '@/components/BuscaMercado'
import { ImportarCaixa } from '@/components/ImportarCaixa'
import { cn } from '@/lib/utils'
import { AREA_MERCADOS, type EstadoModulo } from '@/lib/modulos'
import { ESTADOS, SeletorEstado, useLiberacao, type Registro } from '@/components/master/Liberacao'

interface Modulo { id: string; nome: string; descricao: string; termos: string; ativo: boolean; incluso: boolean; editais?: boolean; coleta_ativa: boolean; venda_ativa: boolean; preco_centavos: number | null; dias: number
  estado?: EstadoModulo; orgs_teste?: string[]; planos?: string[] }
interface Fonte { id: string; modulo: string; nome: string; tipo: string; url: string; ativo: boolean; ultima_coleta: string | null; ultima_tentativa: string | null; solicitada_em: string | null; erro: string | null; registros: number }
interface Acesso { org_id: string; modulo: string; valido_ate: string }
interface Dados { modulos: Modulo[]; fontes: Fonte[]; acessos: Acesso[] }

const rpcMercado = (nome: string, args?: Record<string, unknown>) => consultarComLimite(signal => supabase.rpc(nome, args).abortSignal(signal))
const NOVO: Modulo = { id: '', nome: '', descricao: '', termos: '', ativo: false, incluso: false, coleta_ativa: true, venda_ativa: false, preco_centavos: null, dias: 30 }
/** Estado de liberação (banco antigo sem a coluna: visível = Plano/cliente). */
const estadoDe = (m: Modulo): EstadoModulo => m.estado ?? (m.ativo ? 'teste' : 'oculto')
const corEstado = (e: EstadoModulo) => e === 'liberado' ? 'verde' : e === 'teste' ? 'azul' : e === 'em_breve' ? 'amarelo' : 'neutro'
const atrasada = (f: Fonte) => !!f.ultima_coleta && Date.parse(f.ultima_coleta) < Date.now() - 26 * 3600_000

/** Situação das fontes de um mercado, agrupadas pela plataforma de origem (as 27 listas estaduais da CAIXA viram uma linha). */
function situacao(fontes: Fonte[]) {
  const ativas = fontes.filter((f) => f.ativo)
  const anuncios = ativas.reduce((n, f) => n + (f.registros || 0), 0)
  const problemas = ativas.filter((f) => f.erro || atrasada(f)).length
  const grupos = [...new Set(fontes.map((f) => provedor(f.nome)))].map((nome) => {
    const lista = fontes.filter((f) => provedor(f.nome) === nome)
    const ok = lista.filter((f) => f.ativo && f.ultima_coleta && !f.erro)
    return { nome, lista, ok: ok.length, ativas: lista.filter((f) => f.ativo).length, anuncios: lista.reduce((n, f) => n + (f.ativo ? f.registros || 0 : 0), 0),
      atualizado: ok.map((f) => f.ultima_coleta!).sort().at(-1) ?? null, erros: lista.filter((f) => f.ativo && f.erro) }
  })
  return { ativas: ativas.length, anuncios, problemas, grupos, pronto: anuncios > 0 }
}

export default function MercadosMaster() {
  const qc = useQueryClient()
  const [selecionado, setSelecionado] = useState('imoveis'), [editar, setEditar] = useState<Modulo | null>(null), [ocupado, setOcupado] = useState(false)
  const [novaFonte, setNovaFonte] = useState<{ id: string; modulo: string; nome: string; tipo: 'json'; url: string; ativo: boolean } | null>(null)
  const q = useQuery({ queryKey: ['admin-mercados'], refetchInterval: 30_000, retry: false, queryFn: async () => { const { data, error } = await rpcMercado('admin_mercados'); if (error) throw error; return data as Dados } })
  const orgs = useQuery({ queryKey: ['admin-orgs'], retry: false, queryFn: async () => { const { data, error } = await rpcMercado('admin_organizacoes'); if (error) throw error; return data as { id: string; nome: string }[] } })

  // Cada mercado segue as mesmas opções da aba Funcionalidades (id "mercado-<id>").
  const registros = useMemo(() => Object.fromEntries((q.data?.modulos ?? []).map((v) => [`mercado-${v.id}`, { estado: estadoDe(v), orgs_teste: v.orgs_teste ?? [], planos: v.planos ?? [] }])) as Record<string, Registro>, [q.data])
  const lib = useLiberacao(registros)
  // A área inteira (entrada do menu do usuário) usa o registro 'mercados' da aba Funcionalidades.
  const modulos = useQuery({ queryKey: ['admin-modulos'], queryFn: async () => {
    const { data, error } = await rpcMercado('admin_modulos'); if (error) throw error; return (data ?? {}) as Record<string, Registro>
  }, retry: false })
  const area = useLiberacao(modulos.data)

  async function gravar(rpc: string, args: Record<string, unknown>, ok = 'Salvo') {
    setOcupado(true)
    try {
      const { data, error } = await rpcMercado(rpc, args); if (error) throw error
      void qc.invalidateQueries({ queryKey: ['admin-mercados'] }); void qc.invalidateQueries({ queryKey: ['mercados-catalogo'] })
      toast.success(rpc === 'admin_agendar_mercado' ? `${data} lista(s) na fila. A coleta roda em segundo plano, uma lista por minuto.` : ok)
      return true
    } catch (e) { toast.error(mensagemErro(e)); return false } finally { setOcupado(false) }
  }

  if (q.isLoading) return <Carregando />
  if (q.isError) return <Card className="space-y-3 p-4"><Aviso>{mensagemErro(q.error)}</Aviso><Button onClick={() => q.refetch()}>Tentar novamente</Button></Card>
  const dados = q.data ?? { modulos: [], fontes: [], acessos: [] }
  const vendidos = dados.modulos.filter((m) => !m.incluso)
  const m = vendidos.find((v) => v.id === selecionado) ?? vendidos[0]
  const nomeOrg = (id: string) => orgs.data?.find((o) => o.id === id)?.nome ?? id

  return <>
    <CabecalhoPagina titulo="Mercados especializados"
      descricao="Produtos vendidos à parte das licitações, na área licitaforce.com.br/mercados. Os anúncios vêm das plataformas de origem, não da base de licitações."
      acoes={<Button variante="contorno" onClick={() => setEditar({ ...NOVO })}><Plus className="h-4 w-4" />Novo mercado</Button>} />

    {/* A área inteira: entrada "Mercados especializados" no menu do usuário. */}
    <Card className="mb-4 flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-semibold"><Store className="h-4 w-4" />Área no painel do usuário</p>
        <p className="text-sm text-muted-foreground">Entrada "Mercados especializados" no menu do usuário. Oculto: some do menu e a área não abre. Em breve: aparece com o selo, sem abrir. Plano/cliente: só os planos e clientes escolhidos.</p>
        {area.estado('mercados') === 'teste' && <button type="button" className="mt-1 text-left text-xs text-sky-600 hover:underline dark:text-sky-300" onClick={() => area.abrirTeste(AREA_MERCADOS)}>{area.resumo('mercados')} · alterar</button>}
        {modulos.isError && <p className="mt-1 text-xs text-destructive">Não foi possível ler o estado da área: {modulos.error.message}</p>}
      </div>
      <SeletorEstado item={AREA_MERCADOS} atual={area.estado('mercados')} disabled={!modulos.data || area.ocupado === 'mercados'} aoEscolher={(e) => area.salvar(AREA_MERCADOS, e)} />
    </Card>

    {/* Indicadores e um cartão por mercado, com as mesmas opções da aba Funcionalidades e a venda em um clique. */}
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ['Mercados visíveis', `${vendidos.filter((v) => estadoDe(v) !== 'oculto').length} de ${vendidos.length}`, Eye],
        ['Anúncios no catálogo', dados.fontes.filter((x) => x.ativo).reduce((n, x) => n + (x.registros || 0), 0).toLocaleString('pt-BR'), Package],
        ['Clientes com acesso', String(new Set(dados.acessos.filter((a) => Date.parse(a.valido_ate) > Date.now()).map((a) => a.org_id)).size), Users],
        ['Fontes com problema', String(dados.fontes.filter((x) => x.ativo && (x.erro || atrasada(x))).length), AlertTriangle],
      ].map(([rotulo, valor, Icone]) => { const I = Icone as typeof Eye; return <Card key={rotulo as string} className="p-4"><p className="flex items-center gap-1.5 text-xs text-muted-foreground"><I className="h-3.5 w-3.5" />{rotulo as string}</p><p className="mt-1 text-2xl font-bold tabular-nums">{valor as string}</p></Card> })}
    </div>
    <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {vendidos.map((v) => {
        const s = situacao(dados.fontes.filter((x) => x.modulo === v.id)), clientes = dados.acessos.filter((a) => a.modulo === v.id && Date.parse(a.valido_ate) > Date.now()).length
        const escolhido = v.id === m?.id
        return <div key={v.id}
          className={cn('rounded-xl border bg-card p-4 text-left transition-all hover:border-primary/50 hover:shadow-md', escolhido && 'border-primary ring-1 ring-primary')}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><button type="button" aria-label={`Gerenciar ${v.nome}`} aria-pressed={escolhido} onClick={() => setSelecionado(v.id)} className="max-w-full rounded text-left font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{v.nome}<span className="ml-1.5 text-xs font-normal">Gerenciar</span></button><p className="line-clamp-1 text-xs text-muted-foreground">{v.descricao || 'Sem descrição'}</p></div>
            <Badge cor={s.problemas ? 'amarelo' : s.pronto ? 'verde' : 'neutro'}>{s.pronto ? `${s.anuncios.toLocaleString('pt-BR')} anúncios` : s.problemas ? 'Falha na fonte' : s.ativas ? 'Aguardando coleta' : 'Sem fonte'}</Badge>
          </div>
          <div className="mt-3" onClick={(e) => e.stopPropagation()}>
            <SeletorEstado compacto item={{ id: `mercado-${v.id}`, rotulo: v.nome }} atual={estadoDe(v)} disabled={lib.ocupado === `mercado-${v.id}`} aoEscolher={(e) => lib.salvar({ id: `mercado-${v.id}`, rotulo: v.nome }, e)} />
            {estadoDe(v) === 'teste' && <button type="button" className="mt-1.5 block text-left text-xs text-sky-600 hover:underline dark:text-sky-300" onClick={() => lib.abrirTeste({ id: `mercado-${v.id}`, rotulo: v.nome })}>{lib.resumo(`mercado-${v.id}`)} · alterar</button>}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
            <Interruptor ligado={v.venda_ativa} rotulo={v.venda_ativa && v.preco_centavos ? `Venda · ${formatarMoeda(v.preco_centavos / 100)}` : 'Venda desligada'} disabled={ocupado || !v.ativo || !v.preco_centavos}
              titulo={!v.preco_centavos ? 'Defina o preço primeiro' : !v.ativo ? 'Tire o mercado de Oculto primeiro' : undefined}
              aoMudar={() => gravar('admin_salvar_mercado', { p_dados: { ...v, venda_ativa: !v.venda_ativa } }, v.venda_ativa ? 'Venda desligada' : 'Venda ligada')} />
            <span className="ml-auto inline-flex items-center gap-1 text-muted-foreground"><Users className="h-3.5 w-3.5" />{clientes}</span>
          </div>
        </div>
      })}
    </div>

    {lib.modal}
    {area.modal}
    {m && <MercadoDetalhe key={m.id} m={m} lib={lib} dados={dados} ocupado={ocupado} gravar={gravar} orgs={orgs.data ?? []} nomeOrg={nomeOrg}
      editar={() => setEditar({ ...m })} conectar={() => setNovaFonte({ id: '', modulo: m.id, nome: '', tipo: 'json', url: '', ativo: true })} />}

    <Modal aberto={!!editar} aoFechar={() => setEditar(null)} titulo={editar?.id && dados.modulos.some((x) => x.id === editar.id) ? `Configurar ${editar.nome}` : 'Novo mercado'} largo>
      {editar && <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await gravar('admin_salvar_mercado', { p_dados: { ...editar, termos: editar.termos || editar.id } }, 'Mercado salvo')) setEditar(null) }}>
        {!dados.modulos.some((x) => x.id === editar.id) && <Campo rotulo="Identificador (sem espaços)" htmlFor="mercado-id"><Input id="mercado-id" required pattern="[a-z0-9-]{2,40}" placeholder="ex.: maquinas-agricolas" value={editar.id} onChange={(e) => setEditar({ ...editar, id: e.target.value })} /></Campo>}
        <Campo rotulo="Nome para o cliente" htmlFor="mercado-nome"><Input id="mercado-nome" required minLength={3} value={editar.nome} onChange={(e) => setEditar({ ...editar, nome: e.target.value })} /></Campo>
        <div className="sm:col-span-2"><Campo rotulo="Descrição na vitrine" htmlFor="mercado-descricao"><Input id="mercado-descricao" value={editar.descricao} onChange={(e) => setEditar({ ...editar, descricao: e.target.value })} /></Campo></div>
        <Campo rotulo="Preço do acesso (R$)" htmlFor="mercado-preco"><Input id="mercado-preco" type="number" min="1" step="0.01" value={editar.preco_centavos === null ? '' : editar.preco_centavos / 100} onChange={(e) => setEditar({ ...editar, preco_centavos: e.target.value ? Math.round(Number(e.target.value) * 100) : null, venda_ativa: e.target.value ? editar.venda_ativa : false })} /></Campo>
        <Campo rotulo="Dias de acesso por compra" htmlFor="mercado-dias"><Input id="mercado-dias" required type="number" min="1" max="366" value={editar.dias} onChange={(e) => setEditar({ ...editar, dias: Number(e.target.value) })} /></Campo>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" role="switch" disabled={!editar.ativo || editar.preco_centavos === null} checked={editar.venda_ativa} onChange={(e) => setEditar({ ...editar, venda_ativa: e.target.checked })} />Cliente pode contratar sozinho (pagamento pelo Asaas){!editar.ativo && ' · tire de Oculto antes'}</label>
        <p className="text-xs text-muted-foreground sm:col-span-2">Quem vê e quem usa (Liberado, Plano/cliente, Em breve, Oculto) fica no cartão do mercado, igual à aba Funcionalidades.</p>
        <div className="sm:col-span-2"><Button disabled={ocupado}>Salvar</Button></div>
      </form>}
    </Modal>

    <Modal aberto={!!novaFonte} aoFechar={() => setNovaFonte(null)} titulo="Conectar catálogo autorizado" largo>
      {novaFonte && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await gravar('admin_fonte_mercado', { p_dados: novaFonte }, 'Catálogo conectado. A primeira coleta entra na fila.')) setNovaFonte(null) }}>
        <p className="text-sm text-muted-foreground">Use quando um leiloeiro, banco ou parceiro autorizar a divulgação e fornecer um link com a lista de anúncios em JSON (campos id, titulo, url, descricao, uf, cidade, valor, modalidade, dataPublicacao). O link é lido uma vez por dia.</p>
        <Campo rotulo="Nome da plataforma (aparece para o cliente)" htmlFor="fonte-nome"><Input id="fonte-nome" required value={novaFonte.nome} onChange={(e) => setNovaFonte({ ...novaFonte, nome: e.target.value })} /></Campo>
        <Campo rotulo="Identificador (sem espaços)" htmlFor="fonte-id"><Input id="fonte-id" required pattern="[a-z0-9-]{2,80}" value={novaFonte.id} onChange={(e) => setNovaFonte({ ...novaFonte, id: e.target.value })} /></Campo>
        <Campo rotulo="Link HTTPS da lista em JSON" htmlFor="fonte-url"><Input id="fonte-url" required type="url" value={novaFonte.url} onChange={(e) => setNovaFonte({ ...novaFonte, url: e.target.value })} /></Campo>
        <Button disabled={ocupado}>Conectar</Button>
      </form>}
    </Modal>
  </>
}

function Passo({ ok, alerta, texto }: { ok: boolean; alerta?: boolean; texto: string }) {
  const Icone = alerta ? AlertTriangle : ok ? CheckCircle2 : Circle
  return <span className="inline-flex items-center gap-1.5"><Icone className={cn('h-4 w-4 shrink-0', alerta ? 'text-amber-600' : ok ? 'text-emerald-600' : 'text-muted-foreground')} />{texto}</span>
}

function Secao({ numero, icone: Icone, titulo, children, acoes }: { numero: number; icone: typeof Database; titulo: string; children: ReactNode; acoes?: ReactNode }) {
  return <Card className="space-y-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-semibold"><span className="grid h-6 w-6 place-items-center rounded-full bg-primary/10 text-xs text-primary">{numero}</span><Icone className="h-4 w-4 text-primary" />{titulo}</h3>
      {acoes}
    </div>
    {children}
  </Card>
}

function MercadoDetalhe({ m, lib, dados, ocupado, gravar, orgs, nomeOrg, editar, conectar }: {
  m: Modulo; lib: ReturnType<typeof useLiberacao>; dados: Dados; ocupado: boolean; gravar: (rpc: string, args: Record<string, unknown>, ok?: string) => Promise<boolean>
  orgs: { id: string; nome: string }[]; nomeOrg: (id: string) => string; editar: () => void; conectar: () => void
}) {
  const fontes = dados.fontes.filter((f) => f.modulo === m.id), s = situacao(fontes)
  const acessos = dados.acessos.filter((a) => a.modulo === m.id).sort((a, b) => b.valido_ate.localeCompare(a.valido_ate))
  const [org, setOrg] = useState(''), [dias, setDias] = useState('30'), [verListas, setVerListas] = useState(false)
  const [aba, setAba] = useState<'anuncios' | 'fontes' | 'venda' | 'clientes'>(s.pronto ? 'anuncios' : 'fontes')
  const item = { id: `mercado-${m.id}`, rotulo: m.nome }, estado = estadoDe(m)
  const ativosAgora = acessos.filter((a) => Date.parse(a.valido_ate) > Date.now()).length

  return <section className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h2 className="text-xl font-semibold">{m.nome}</h2><p className="text-sm text-muted-foreground">{m.descricao}</p></div>
      <div className="flex flex-wrap gap-2">
        <Button tamanho="sm" variante="contorno" onClick={editar}><Pencil className="h-4 w-4" />Editar</Button>
        <Button tamanho="sm" disabled={ocupado || !m.coleta_ativa || !s.ativas} onClick={() => gravar('admin_agendar_mercado', { p_modulo: m.id })}><RefreshCw className="h-4 w-4" />Atualizar anúncios</Button>
      </div>
    </div>
    <Card className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-medium">Quem vê e quem usa <Badge cor={corEstado(estado)}>{ESTADOS.find((e) => e.id === estado)!.rotulo}</Badge></p>
        <p className="text-sm text-muted-foreground">{estado === 'liberado' ? 'Todos os clientes usam, sem pagar à parte.' : estado === 'teste' ? 'Beta: abre para os planos e clientes escolhidos; os demais veem na vitrine e podem contratar.' : estado === 'em_breve' ? 'Aparece na vitrine como "Em breve", sem abrir nem vender.' : 'Ninguém vê este mercado.'}</p>
        {estado === 'teste' && <button type="button" className="mt-1 text-left text-xs text-sky-600 hover:underline dark:text-sky-300" onClick={() => lib.abrirTeste(item)}>{lib.resumo(item.id)} · alterar</button>}
      </div>
      <SeletorEstado item={item} atual={estado} disabled={lib.ocupado === item.id} aoEscolher={(e) => lib.salvar(item, e)} />
    </Card>
    <Abas<'anuncios' | 'fontes' | 'venda' | 'clientes'> atual={aba} aoTrocar={setAba} abas={[
      { id: 'anuncios', rotulo: 'Anúncios', contagem: s.anuncios },
      { id: 'fontes', rotulo: 'Fontes', contagem: s.problemas || undefined },
      { id: 'venda', rotulo: 'Vitrine e venda' },
      { id: 'clientes', rotulo: 'Clientes', contagem: ativosAgora },
    ]} />
    {aba === 'anuncios' && (s.pronto ? <BuscaMercado admin modulo={m} /> : <Aviso tipo="info">Ainda não há anúncios neste mercado. Veja a aba Fontes para conectar ou atualizar as plataformas de origem.</Aviso>)}
    {aba === 'fontes' && <>

    <Secao numero={1} icone={Database} titulo="De onde vêm os dados"
      acoes={<div className="flex flex-wrap gap-2">
        <Button tamanho="sm" variante="contorno" disabled={ocupado || !m.coleta_ativa || !s.ativas} onClick={() => gravar('admin_agendar_mercado', { p_modulo: m.id })}><RefreshCw className="h-4 w-4" />Atualizar agora</Button>
        <Button tamanho="sm" variante="contorno" disabled={ocupado} onClick={() => gravar('admin_coleta_mercado', { p_modulo: m.id, p_ativa: !m.coleta_ativa }, m.coleta_ativa ? 'Coleta pausada' : 'Coleta diária ligada')}>{m.coleta_ativa ? 'Pausar coleta' : 'Ligar coleta diária'}</Button>
      </div>}>
      <Aviso tipo="info">Catálogo próprio de bens à venda. Este módulo não consulta a base de licitações.</Aviso>
      {fontes.some((f) => f.tipo.startsWith('caixa')) && <ImportarCaixa />}
      {!fontes.length && <Aviso tipo="info">Nenhuma plataforma de origem conectada. Este mercado só pode ser vendido depois de conectar um catálogo autorizado (leiloeiro, banco ou parceiro).</Aviso>}
      {s.grupos.map((g) => (
        <div key={g.nome} className="rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 font-medium"><Landmark className="h-4 w-4 text-primary" />{g.nome}</p>
            <Badge cor={g.erros.length && !g.ok ? 'vermelho' : g.erros.length ? 'amarelo' : g.ok ? 'verde' : 'azul'}>{g.ok ? `${g.ok} de ${g.ativas} listas em dia` : g.erros.length ? 'Falhando' : 'Na fila'}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{g.anuncios.toLocaleString('pt-BR')} anúncios{g.atualizado ? ` · última atualização ${formatarDataHora(g.atualizado)}` : ' · ainda sem coleta concluída'}</p>
          {g.erros[0]?.erro && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{g.erros.length} lista(s) com falha: {g.erros[0].erro}</p>}
          {g.lista.length > 1 && <button type="button" className="mt-2 text-xs font-medium text-primary" onClick={() => setVerListas((v) => !v)}>{verListas ? 'Esconder listas' : `Ver as ${g.lista.length} listas`}</button>}
          {(verListas || g.lista.length === 1) && <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
            {g.lista.map((f) => <li key={f.id} className="flex items-center justify-between gap-2 rounded border px-2 py-1">
              <span className="min-w-0 truncate">{f.nome} · {f.registros.toLocaleString('pt-BR')}{f.erro ? ' · falha' : f.ultima_coleta ? '' : ' · na fila'}</span>
              <button type="button" className="shrink-0 text-primary disabled:opacity-50" disabled={ocupado} onClick={() => gravar('admin_fonte_mercado_ativa', { p_id: f.id, p_ativa: !f.ativo }, f.ativo ? 'Lista pausada' : 'Lista ligada')}>{f.ativo ? 'Pausar' : 'Ligar'}</button>
            </li>)}
          </ul>}
        </div>
      ))}
      <Button tamanho="sm" variante="fantasma" onClick={conectar}><Plus className="h-4 w-4" />Conectar catálogo autorizado</Button>
    </Secao>
    </>}

    {aba === 'venda' && <Secao numero={2} icone={ShoppingCart} titulo="Vitrine e venda" acoes={<Button tamanho="sm" variante="contorno" onClick={editar}>Configurar preço e descrição</Button>}>
      <div className="flex flex-wrap gap-2">
        <Button variante="contorno" disabled={ocupado || !m.ativo || !m.preco_centavos} onClick={() => gravar('admin_salvar_mercado', { p_dados: { ...m, venda_ativa: !m.venda_ativa } }, m.venda_ativa ? 'Venda desligada' : 'Venda ligada')}>{m.venda_ativa ? 'Desligar venda' : 'Ligar venda'}</Button>
      </div>
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div><p className="text-xs text-muted-foreground">Na vitrine dos clientes</p><Passo ok={estado === 'liberado' || estado === 'teste'} texto={ESTADOS.find((e) => e.id === estado)!.rotulo} /></div>
        <div><p className="text-xs text-muted-foreground">Preço</p><strong>{m.preco_centavos != null ? `${formatarMoeda(m.preco_centavos / 100)} por ${m.dias} dias` : 'Não definido'}</strong></div>
        <div><p className="text-xs text-muted-foreground">Contratação pelo cliente</p><Passo ok={m.venda_ativa} texto={m.venda_ativa ? 'Ligada' : 'Desligada'} /></div>
      </div>
      {m.ativo && !s.pronto && <Aviso tipo="info">O mercado está visível, mas ainda não tem anúncios. O cliente verá "carga em andamento".</Aviso>}
      <p className="text-xs text-muted-foreground">A contratação pelo cliente usa o Asaas de produção. Sem ele, libere por plano ou cliente em "Quem vê e quem usa", ou por período na aba Clientes.</p>
    </Secao>}

    {aba === 'clientes' && <Secao numero={3} icone={Users} titulo="Acesso por período">
      <p className="text-sm text-muted-foreground">Libera um cliente por alguns dias (ex.: pagou fora do sistema). Para liberar sem prazo, por plano ou por cliente, use "Quem vê e quem usa" acima.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
        <Select aria-label="Cliente" value={org} onChange={(e) => setOrg(e.target.value)}><option value="">Escolha o cliente</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</Select>
        <Input aria-label="Dias de acesso" type="number" min="1" max="3660" value={dias} onChange={(e) => setDias(e.target.value)} />
        <Button disabled={ocupado || !org || !(Number(dias) > 0)} onClick={async () => { if (await gravar('admin_acesso_mercado', { p_org: org, p_modulo: m.id, p_dias: Number(dias) }, 'Acesso liberado')) setOrg('') }}>Liberar acesso</Button>
      </div>
      {acessos.length ? <ul className="divide-y rounded-lg border text-sm">{acessos.map((a) => {
        const valido = Date.parse(a.valido_ate) > Date.now()
        return <li key={a.org_id} className="flex flex-wrap items-center justify-between gap-2 p-2">
          <span className="min-w-0">{nomeOrg(a.org_id)} <span className="text-xs text-muted-foreground">· {valido ? 'até' : 'encerrado em'} {formatarDataHora(a.valido_ate)}</span></span>
          {valido && <Button tamanho="sm" variante="fantasma" disabled={ocupado} onClick={() => gravar('admin_acesso_mercado', { p_org: a.org_id, p_modulo: m.id, p_dias: 0 }, 'Acesso encerrado')}>Encerrar</Button>}
        </li>
      })}</ul> : <p className="text-sm text-muted-foreground">Nenhum cliente com liberação manual. Compras pagas pelo cliente valem até o vencimento.</p>}
    </Secao>}
  </section>
}

function Interruptor({ ligado, rotulo, aoMudar, disabled, titulo }: { ligado: boolean; rotulo: string; aoMudar: () => void; disabled?: boolean; titulo?: string }) {
  return <button type="button" role="switch" aria-checked={ligado} disabled={disabled} title={titulo} onClick={aoMudar}
    className="inline-flex items-center gap-1.5 rounded-full border px-2 py-1 transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
    <span className={cn('relative h-4 w-7 rounded-full transition-colors', ligado ? 'bg-emerald-500' : 'bg-muted-foreground/30')}><span className={cn('absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all', ligado ? 'left-3.5' : 'left-0.5')} /></span>
    <span className="font-medium">{rotulo}</span>
  </button>
}
