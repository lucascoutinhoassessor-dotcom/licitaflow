import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Copy, Database, ExternalLink, HeartPulse, KeyRound, RefreshCw, Settings2, ShieldCheck, Wrench, XCircle } from 'lucide-react'
import { acaoSaude, descreverObjeto, impactoDaMigracao, nomeMigracao, type ConfigSaude, type Correcao, type EstadoItem, type ItemConfig, type RespostaSaude } from '@/lib/saude'
import { formatarDataHora } from '@/lib/format'
import { cn } from '@/lib/utils'
import { GUIAS_SAUDE } from './guiasSaude'
import RotinasEBases from '@/components/master/RotinasEBases'
import { Aviso, Badge, Button, CabecalhoPagina, Card, Carregando, Input } from '@/components/ui'

const ICONE: Record<EstadoItem, typeof CheckCircle2> = { ok: CheckCircle2, atencao: AlertTriangle, falha: XCircle }
const COR: Record<EstadoItem, string> = { ok: 'text-emerald-600 dark:text-emerald-400', atencao: 'text-amber-600 dark:text-amber-400', falha: 'text-rose-600 dark:text-rose-400' }

const SEM_CONFIG: ConfigSaude = { tabela: false, chave: null, autocorrecao: false, ref: null, verificado_em: null, corrigido_em: null, correcao: null, faltas: [] }

/** Master → Saúde do sistema: confere banco e configurações e corrige sozinho o que for seguro. */
export default function Saude() {
  const qc = useQueryClient()
  const [ocupado, setOcupado] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['saude-sistema'], retry: false, staleTime: 60_000, queryFn: () => acaoSaude('saude_verificar') })

  async function executar(acao: string, dados: Record<string, unknown> = {}, sucesso?: (r: RespostaSaude) => string | null) {
    setOcupado(acao)
    try {
      const r = await acaoSaude(acao, dados)
      if (r.diagnostico) qc.setQueryData(['saude-sistema'], r)
      else await qc.invalidateQueries({ queryKey: ['saude-sistema'] })
      await qc.invalidateQueries({ queryKey: ['saude-resumo'] })
      const msg = sucesso?.(r)
      if (msg) toast.success(msg)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupado(null)
    }
  }

  const d = q.data?.diagnostico
  const config = q.data?.config
  const tudoOk = d && d.resumo.falhas === 0 && d.resumo.atencao === 0

  return <>
    <CabecalhoPagina
      titulo="Saúde do sistema"
      descricao="Confere o banco de dados e as configurações que fazem o LicitaForce funcionar, mostra o que está parado para os clientes e corrige sozinho o que for seguro."
      acoes={<Button variante="contorno" carregando={ocupado === 'saude_verificar' || q.isFetching} onClick={() => executar('saude_verificar')}><RefreshCw className="h-4 w-4" /> Verificar agora</Button>}
    />
    {q.isLoading && <Carregando />}
    {q.isError && <Aviso>{(q.error as Error).message}</Aviso>}
    {/* Mesmo sem diagnóstico, dá para cadastrar a chave: ela pode ser justamente o que falta para a verificação funcionar. */}
    {q.isError && !d && <div className="mt-5"><ChaveECorrecao config={SEM_CONFIG} ocupado={ocupado} executar={executar} /></div>}
    {d && config && <div className="space-y-5">
      <Card className={cn('flex flex-wrap items-center gap-4 p-5', tudoOk ? 'border-emerald-500/40' : d.resumo.falhas ? 'border-rose-500/40' : 'border-amber-500/40')}>
        <HeartPulse className={cn('h-10 w-10 shrink-0', tudoOk ? 'text-emerald-500' : d.resumo.falhas ? 'text-rose-500' : 'text-amber-500')} />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold">{tudoOk ? 'Configurações e estrutura verificadas' : [d.resumo.falhas && `${d.resumo.falhas} falha(s)`, d.resumo.atencao && `${d.resumo.atencao} ponto(s) de atenção`].filter(Boolean).join(' · ')}</p>
          <p className="text-sm text-muted-foreground">Verificado em {formatarDataHora(d.verificado_em)} · conferência do banco {d.modo === 'completo' ? 'completa' : 'parcial (só tabelas e colunas; a completa precisa da chave de acesso funcionando)'}.</p>
        </div>
      </Card>
      {q.data?.correcao && <ResultadoCorrecao correcao={q.data.correcao} />}

      <ChaveECorrecao config={config} ocupado={ocupado} executar={executar} />

      <Card id="banco-de-dados" className="scroll-mt-24 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Database className="h-5 w-5 text-primary" />Banco de dados</h2>
          {d.plano.aplicar.length > 0 && <Button carregando={ocupado === 'saude_corrigir'} disabled={!config.chave || config.chave.recusada} title={!config.chave ? 'Cole a chave de acesso do Supabase acima' : config.chave.recusada ? 'A chave foi recusada: cole uma nova acima' : undefined}
            onClick={() => executar('saude_corrigir', {}, (r) => r.correcao ? `${r.correcao.resultados.filter((x) => x.ok).length} atualização(ões) aplicada(s).` : null)}>
            <Wrench className="h-4 w-4" /> Corrigir agora ({d.plano.aplicar.length})
          </Button>}
        </div>
        {d.migracoes.problemas.length === 0
          ? <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="h-4 w-4" />Todas as {d.migracoes.aplicadas} atualizações conferidas estão aplicadas{d.migracoes.sem_verificacao ? ` (${d.migracoes.sem_verificacao} só mudam dados ou funções existentes e não têm como ser conferidas)` : ''}.</p>
          : <>
            <p className="mb-3 text-sm text-muted-foreground">Estas atualizações do banco não foram aplicadas em produção. Enquanto faltarem, as funções que dependem delas aparecem como indisponíveis para os clientes.</p>
            {(!config.chave || config.chave.recusada) && d.plano.aplicar.length > 0 && <div className="mb-3"><Aviso tipo="info">"Corrigir agora" só funciona depois de salvar a <a href="#chave-supabase" className="font-medium underline">chave de acesso do Supabase</a> no quadro acima. Sem a chave, aplique cada uma à mão, na ordem da lista: "Copiar SQL", depois "Abrir SQL Editor", cole e clique em Run.</Aviso></div>}
            {d.plano.bloqueio && <div className="mb-3"><Aviso tipo="info">A atualização <b>{nomeMigracao(d.plano.bloqueio).nome}</b> está meio aplicada. Ela e as seguintes não são aplicadas sozinhas (rodar de novo poderia falhar ou duplicar dados): abra o SQL e confira no Supabase.</Aviso></div>}
            <ul className="space-y-3">{d.migracoes.problemas.map((m) => <MigracaoPendente key={m.arquivo} m={m} ref_={config.ref} />)}</ul>
          </>}
      </Card>

      <Card className="p-5">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><Settings2 className="h-5 w-5 text-primary" />Configurações</h2>
        <ul className="divide-y">{[...d.configuracoes].sort((a, b) => ordem(a) - ordem(b)).map((c) => <LinhaConfig key={c.id} c={c} />)}</ul>
      </Card>

      <Card className="p-5">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold"><ShieldCheck className="h-5 w-5 text-primary" />Falhas encontradas pelos clientes</h2>
        <p className="mb-3 text-sm text-muted-foreground">Quando uma tela do app esbarra em algo que falta no banco, o próprio app avisa aqui (e, com a correção automática ligada, o servidor corrige). Os demais erros de tela ficam em <Link className="text-primary hover:underline" to="/master/logs">Logs → Uso dos clientes</Link>.</p>
        {config.faltas.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma falta registrada.</p>
          : <ul className="divide-y text-sm">{config.faltas.map((f) => <li key={`${f.objeto}-${f.em}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="font-mono text-xs">{f.objeto}</span>
            <span className="text-xs text-muted-foreground">{formatarDataHora(f.em)}{f.vezes > 1 ? ` · ${f.vezes} vezes` : ''}</span>
          </li>)}</ul>}
      </Card>
    </div>}
    <div className="mt-5"><RotinasEBases /></div>
  </>
}

const ordem = (c: ItemConfig) => (c.estado === 'falha' ? 0 : c.estado === 'atencao' ? 1 : 2)

function LinhaConfig({ c }: { c: ItemConfig }) {
  const Icone = ICONE[c.estado]
  const guia = GUIAS_SAUDE[c.id] ?? (c.id.startsWith('tabela-') ? {
    passos: ['Na seção Banco de dados, localize a tabela citada no aviso. Confira primeiro se é falha de leitura ou se uma atualização realmente está pendente.', 'Não aplique SQL sem revisar a alteração e confirmar um backup restaurável.'],
    interno: { href: '#banco-de-dados', titulo: 'Ir para Banco de dados' },
    externo: [],
  } : undefined)
  const destino = guia?.interno?.href ?? c.link
  const link = 'inline-flex min-h-9 items-center gap-1 text-primary underline underline-offset-2'
  return <li className="flex gap-3 py-3">
    <Icone className={cn('mt-0.5 h-5 w-5 shrink-0', COR[c.estado])} />
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium">{c.titulo} <span className="text-xs font-normal text-muted-foreground">· {c.area}</span></p>
      <p className="text-sm text-muted-foreground">{c.detalhe}</p>
      {c.correcao && <p className="mt-1 text-sm"><b>Como corrigir:</b> {c.correcao}</p>}
      {(guia || (destino && destino !== '/master/saude')) && <div className="mt-2 flex flex-wrap items-start gap-x-4">
        {destino && destino !== '/master/saude' && (destino.startsWith('#')
          ? <a href={destino} className={cn(link, 'text-sm font-medium')} aria-label={`Abrir ${c.titulo}`}>Abrir</a>
          : <Link to={destino} className={cn(link, 'text-sm font-medium')} aria-label={`Abrir ${c.titulo}`}>Abrir</Link>)}
        {guia && <details className="min-w-0 flex-1 basis-48 text-sm">
          <summary className="min-h-9 cursor-pointer py-2 font-semibold text-primary" aria-label={`Tutorial: ${c.titulo}`}>Como configurar e testar</summary>
          <ol className="list-decimal space-y-2 break-words pl-5 text-muted-foreground">{guia.passos.map(passo => <li key={passo}>{passo}</li>)}</ol>
          <div className="mt-2 flex flex-wrap gap-x-4">
            {guia.externo?.map(site => <a key={site.href} href={site.href} target="_blank" rel="noopener noreferrer" className={link}>{site.titulo}<ExternalLink aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /></a>)}
          </div>
          {guia.externo?.length ? <p className="mt-1 text-xs text-muted-foreground">Nunca compartilhe senhas ou chaves pelo chat.</p> : null}
        </details>}
      </div>}
    </div>
  </li>
}

function MigracaoPendente({ m, ref_ }: { m: RespostaSaude['diagnostico']['migracoes']['problemas'][number]; ref_: string | null }) {
  const [copiando, setCopiando] = useState(false)
  const n = nomeMigracao(m.arquivo)
  const impacto = impactoDaMigracao(m)
  async function copiar() {
    setCopiando(true)
    try {
      const { sql } = await acaoSaude<{ sql: string }>('saude_sql', { arquivo: m.arquivo })
      await navigator.clipboard.writeText(sql)
      toast.success('SQL copiado. Cole no SQL Editor do Supabase e clique em Run.')
    } catch (e) { toast.error((e as Error).message) } finally { setCopiando(false) }
  }
  return <li className="rounded-xl border p-3">
    <div className="flex flex-wrap items-center gap-2">
      <Badge cor={m.estado === 'pendente' ? 'vermelho' : 'amarelo'}>{m.estado === 'pendente' ? 'Não aplicada' : 'Meio aplicada'}</Badge>
      <span className="font-medium capitalize">{n.nome}</span>
      {n.data && <span className="text-xs text-muted-foreground">{n.data}</span>}
    </div>
    {impacto.length > 0 && <p className="mt-1.5 text-sm"><b>Parado para os clientes:</b> {impacto.join('; ')}.</p>}
    <p className="mt-1.5 text-xs text-muted-foreground">Falta: {m.faltando.map(descreverObjeto).join(', ')}{m.mais ? ` e mais ${m.mais}` : ''}.</p>
    <div className="mt-2 flex flex-wrap gap-2">
      <Button tamanho="sm" variante="contorno" carregando={copiando} onClick={copiar}><Copy className="h-3.5 w-3.5" /> Copiar SQL</Button>
      {ref_ && <a href={`https://supabase.com/dashboard/project/${ref_}/sql/new`} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-semibold hover:bg-muted">Abrir SQL Editor <ExternalLink className="h-3.5 w-3.5" /></a>}
      <span className="self-center font-mono text-[11px] text-muted-foreground">{m.arquivo}</span>
    </div>
  </li>
}

function ResultadoCorrecao({ correcao }: { correcao: Correcao }) {
  const ok = correcao.resultados.filter((r) => r.ok)
  const falha = correcao.resultados.find((r) => !r.ok)
  return <Aviso tipo={falha ? 'erro' : 'sucesso'}>
    {ok.length > 0 && <>Aplicada(s) agora: {ok.map((r) => nomeMigracao(r.arquivo).nome).join(', ')}. </>}
    {falha && <>A atualização <b>{nomeMigracao(falha.arquivo).nome}</b> falhou e nada dela foi gravado: {falha.erro}</>}
    {!falha && correcao.restantes > 0 && <>Ainda faltam {correcao.restantes}: clique em "Corrigir agora" de novo.</>}
  </Aviso>
}

function ChaveECorrecao({ config, ocupado, executar }: { config: ConfigSaude; ocupado: string | null; executar: (acao: string, dados?: Record<string, unknown>, sucesso?: (r: RespostaSaude) => string | null) => Promise<void> }) {
  const [token, setToken] = useState('')
  function salvar(e: FormEvent) {
    e.preventDefault()
    void executar('saude_salvar_chave', { token: token.trim() }, () => { setToken(''); return 'Chave salva e conferida. Verificando o banco…' }).then(() => executar('saude_verificar'))
  }
  return <Card id="chave-supabase" className="scroll-mt-24 p-5">
    <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold"><KeyRound className="h-5 w-5 text-primary" />Correção automática</h2>
    <p className="mb-4 text-sm text-muted-foreground">Com a chave de acesso do Supabase, o painel confere o banco por completo e aplica as atualizações do próprio LicitaForce que faltarem, uma por vez e em transação (se der erro, nada fica pela metade). Cada correção fica registrada em Logs.</p>
    {config.chave
      && <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <Badge cor={config.chave.recusada ? 'vermelho' : 'verde'}>{config.chave.recusada ? 'Chave recusada' : 'Chave ativa'}</Badge>
        <span>terminada em <b className="font-mono">{config.chave.final}</b> · {config.chave.origem === 'painel' ? 'salva neste painel (cifrada)' : 'variável SUPABASE_ACCESS_TOKEN da Vercel'}</span>
        {config.chave.origem === 'painel' && <Button tamanho="sm" variante="fantasma" carregando={ocupado === 'saude_remover_chave'} onClick={() => confirm('Remover a chave? A correção automática será desligada.') && void executar('saude_remover_chave', {}, () => 'Chave removida.')}>Remover</Button>}
      </div>}
    {config.chave?.recusada && <div className="mb-4"><Aviso>O Supabase recusou esta chave: ela venceu ou foi revogada. A correção automática fica parada até você colar uma nova abaixo. Ela substitui a atual.</Aviso></div>}
    <form onSubmit={salvar} className="mb-4 space-y-2">
        {config.chave && <p className="text-sm font-medium">Trocar a chave</p>}
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Abra <a className="text-primary hover:underline" href="https://supabase.com/dashboard/account/tokens" target="_blank" rel="noopener noreferrer">supabase.com → Account → Access Tokens</a> com a conta dona do projeto.</li>
          <li>Clique em <b>Generate new token</b>, dê o nome "LicitaForce saúde" e copie.</li>
          <li>Cole aqui. A chave é conferida no Supabase, guardada cifrada e nunca volta para a tela.{config.chave ? ' Ela substitui a atual.' : ''}</li>
        </ol>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input type="password" autoComplete="off" placeholder="sbp_…" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Chave de acesso do Supabase" />
          <Button type="submit" disabled={!token.trim()} carregando={ocupado === 'saude_salvar_chave'}>Salvar chave</Button>
        </div>
      </form>
    <label className={cn('flex items-start gap-3 rounded-xl border p-3', !config.chave && 'opacity-60')}>
      <input type="checkbox" role="switch" className="mt-1 h-4 w-4" disabled={!config.chave || !config.tabela || ocupado === 'saude_autocorrecao'} checked={config.autocorrecao}
        onChange={(e) => void executar('saude_autocorrecao', { ligar: e.target.checked }, (r) => (r.config?.autocorrecao ? 'Correção automática ligada.' : 'Correção automática desligada.'))} />
      <span className="text-sm">
        <span className="font-medium">Corrigir sozinho</span>
        <span className="block text-muted-foreground">Aplica as atualizações que faltarem de hora em hora, quando o painel master é aberto e quando um cliente esbarra numa função sem a atualização. Atualizações meio aplicadas nunca são reaplicadas sozinhas.</span>
      </span>
    </label>
    {config.corrigido_em && <p className="mt-2 text-xs text-muted-foreground">Última correção: {formatarDataHora(config.corrigido_em)}{config.correcao?.origem ? ` · ${config.correcao.origem}` : ''}.</p>}
  </Card>
}
