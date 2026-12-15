import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, ChevronDown, CircleCheck, KeyRound, Search } from 'lucide-react'
import { useModulos } from '@/hooks/useModulos'
import { useOrg } from '@/providers/OrgProvider'
import { CONFIGURACOES_ATIVACAO, funcoesParaAtivar, motivoDaLiberacao, TUTORIAL_LIBERACAO } from '@/lib/guiaAtivacao'
import { linkTutorialAjuda } from '@/lib/centralAjuda'
import { Badge, Card } from '@/components/ui'

const link='inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline'
export default function GuiaAtivacaoCliente() {
  const { estados, carregando, falha }=useModulos()
  const { empresas, podeAdministrar }=useOrg()
  const [busca,setBusca]=useState('')
  const [todos,setTodos]=useState(false)
  const [expandir,setExpandir]=useState(false)
  const funcoes=funcoesParaAtivar(estados)
  const pendentes=funcoes.filter(f=>f.estado!=='liberado')
  const termo=busca.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim()
  const lista=(todos?funcoes:pendentes).filter(f=>(f.nome+' '+f.grupo).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().includes(termo))
  const visiveis=expandir||termo ? lista : lista.slice(0,4)
  return <Card className="mb-6 space-y-4 border-primary/30 p-4 sm:p-5">
    <div className="flex items-start gap-3">
      <KeyRound className="mt-1 h-5 w-5 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold">Libere e configure suas funções</h2>
        <p className="text-sm text-muted-foreground">Veja o que falta ativar e siga o passo a passo de cada procedimento.</p>
        {estados ? <p className="mt-1 text-sm"><strong>{pendentes.length}</strong> funções aguardam liberação nesta conta.</p>
          : <p role="status" className="mt-1 text-sm text-muted-foreground">{carregando?'Conferindo as liberações da conta…':'Não foi possível confirmar as liberações agora. Os tutoriais continuam disponíveis; tente novamente ao reconectar.'}</p>}
      </div>
      <Link to={linkTutorialAjuda(TUTORIAL_LIBERACAO)} className={link}><BookOpen className="h-4 w-4" aria-hidden /><span>Como liberar</span></Link>
    </div>
    {falha && estados && <p role="alert" className="text-sm text-muted-foreground">A última consulta falhou. Exibindo as liberações confirmadas anteriormente; confira novamente após reconectar.</p>}
    {estados && <>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <input aria-label="Pesquisar funções e filtros" placeholder="Pesquisar uma função ou filtro" className="min-h-10 min-w-0 flex-1 bg-transparent text-sm outline-none" value={busca} onChange={e=>setBusca(e.target.value)} />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={todos} onChange={e=>{setTodos(e.target.checked);setExpandir(false)}} />Incluir funções liberadas</label>
      </div>
      <ul className="grid gap-3 md:grid-cols-2">{visiveis.map(f=><li key={f.id} className="min-w-0 rounded-xl border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-medium">{f.nome}</h3><Badge cor={f.estado==='liberado'?'verde':'amarelo'}>{f.estado==='liberado'?'Liberada':f.estado==='em_breve'?'Em breve':'Liberação necessária'}</Badge></div>
        <p className="mt-1 text-xs text-muted-foreground">{f.grupo}</p>
        <p className="mt-2 text-sm text-muted-foreground">{motivoDaLiberacao(f.estado)}</p>
        <details className="mt-2">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold text-primary">Passo a passo {f.estado==='liberado'?'para usar':'para liberar'}</summary>
          {f.estado!=='liberado' && <ol className="ml-5 list-decimal space-y-2 text-sm">
            <li>Confira o plano e os limites em <Link className="underline" to="/app/plano">Meu plano e uso</Link>.</li>
            <li>{podeAdministrar?'Solicite à equipe LicitaForce a conferência da função e das condições de acesso.':'Peça ao responsável pela sua conta que confira a função e as condições de acesso com a equipe LicitaForce.'} Informe o nome “{f.nome}”.</li>
            <li>Aguarde a liberação para esta conta. Depois, volte à plataforma e siga o tutorial de uso. Permissões do aparelho não liberam uma função do plano.</li>
          </ol>}
          <div className="mt-2 flex flex-wrap gap-x-4">
            {f.estado!=='liberado' && <Link className={link} to="/suporte">Pedir orientação à equipe</Link>}
            <Link className={link} to={linkTutorialAjuda(f.tutorial)}>{f.tutorial===TUTORIAL_LIBERACAO?'Tutorial de liberação':f.estado!=='liberado'?'Tutorial de uso após liberação':'Tutorial de uso'}</Link>
          </div>
        </details>
      </li>)}</ul>
      {!lista.length && <p className="text-sm text-muted-foreground">{termo?'Nenhuma função corresponde à pesquisa.':'Nenhuma função aguardando liberação no catálogo desta conta.'}</p>}
      {!termo && lista.length>4 && <button type="button" className={link} aria-expanded={expandir} onClick={()=>setExpandir(!expandir)}>{expandir?'Mostrar menos':`Ver todas as ${lista.length} funções`}<ChevronDown className="h-4 w-4" aria-hidden /></button>}
    </>}
    <details className="border-t pt-3">
      <summary className="min-h-10 cursor-pointer py-2 font-semibold">Configuração e tutoriais dos procedimentos</summary>
      <p className="mb-3 text-sm text-muted-foreground">A liberação da função e a configuração são etapas diferentes. A instalação, o portal e as permissões precisam ser conferidos no aparelho em que serão usados.</p>
      <ul className="grid gap-3 md:grid-cols-2">{CONFIGURACOES_ATIVACAO.map(c=><li key={c.id} className="rounded-lg border p-3">
        <h3 className="font-medium">{c.nome}</h3>
        {c.id==='empresa' && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">{empresas.length>0?<><CircleCheck className="h-3 w-3" aria-hidden />Empresa cadastrada; confira o perfil</>:'Falta cadastrar uma empresa'}</p>}
        <p className="mt-1 text-sm text-muted-foreground">{c.texto}</p>
        <Link className={link} to={linkTutorialAjuda(c.tutorial)}>Ver passo a passo</Link>
      </li>)}</ul>
    </details>
  </Card>
}
