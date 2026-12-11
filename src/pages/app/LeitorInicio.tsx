import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, FileSearch } from 'lucide-react'
import { Button, Card, Carregando, Input, Vazio } from '@/components/ui'
import { useLista } from '@/hooks/useDados'
import { useRecursos } from '@/hooks/useModulos'
import { controleDe, rotaLeitor } from '@/lib/leitor'
import type { Processo } from '@/types/db'

const LOTE = 12
const voltar = <Link to="/app/agentes" className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
  <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Central de assistentes
</Link>

export function GuardaLeitor({ children }: { children: ReactNode }) {
  const recursos = useRecursos()
  if (recursos.estados === null) return <Carregando />
  const estado = recursos.estado('recurso-agente-leitor')
  if (estado === 'liberado') return children
  return <>{voltar}<Vazio icone={FileSearch}
    titulo={estado === 'em_breve' ? 'Leitor de editais em breve' : 'Assistente indisponível'}
    texto={estado === 'em_breve' ? 'O Leitor de editais ainda não está liberado para esta organização.' : 'Este assistente não está disponível para esta organização.'} /></>
}

type ProcessoDoLeitor = Pick<Processo, 'id' | 'numero' | 'objeto' | 'orgao_nome' | 'pncp_controle' | 'link_edital'>

export function selecionarProcessosDoLeitor(processos: ProcessoDoLeitor[], consulta: string) {
  const normalizar = (texto: string) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const termos = normalizar(consulta).split(/\s+/).filter(Boolean)
  return processos.flatMap(p => {
    const controle = controleDe(p.pncp_controle ?? '') ?? controleDe(p.link_edital ?? '')
    if (!controle) return []
    const texto = normalizar([p.numero, p.objeto, p.orgao_nome, controle].filter(Boolean).join(' '))
    return termos.every(t => texto.includes(t)) ? [{ ...p, controle, rota: rotaLeitor(controle) }] : []
  })
}

export default function LeitorInicio() {
  const navigate = useNavigate()
  const [entrada, setEntrada] = useState('')
  const [erro, setErro] = useState(false)
  const [consulta, setConsulta] = useState('')
  const [limite, setLimite] = useState(LOTE)
  const processos = useLista<Processo>('processos', { porEmpresa: false, ordem: ['updated_at', false], chave: ['leitor-editais'] })
  const lista = selecionarProcessosDoLeitor(processos.data ?? [], consulta)
  function abrir(e: FormEvent) {
    e.preventDefault()
    const controle = controleDe(entrada)
    if (!controle) { setErro(true); return }
    navigate(rotaLeitor(controle))
  }
  return <>
    {voltar}
    <Card className="mb-5 space-y-4 p-4 sm:p-6">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold"><FileSearch aria-hidden="true" className="h-6 w-6 shrink-0 text-primary" />Leitor de editais</h1>
        <p className="mt-1 text-sm text-muted-foreground">Selecione um edital para conferir exigências, documentos, prazos e riscos com os trechos originais.</p>
      </header>
      <form onSubmit={abrir} className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <label className="mb-1.5 block text-sm font-medium" htmlFor="leitor-entrada">Link do edital ou número de controle PNCP</label>
          <Input id="leitor-entrada" value={entrada} onChange={e => { setEntrada(e.target.value); setErro(false) }}
            aria-invalid={erro || undefined} aria-describedby="leitor-ajuda" placeholder="Cole o link do PNCP ou número de controle" maxLength={2048} />
          <p id="leitor-ajuda" className={erro ? 'mt-1 text-xs text-destructive' : 'mt-1 text-xs text-muted-foreground'} role={erro ? 'alert' : undefined}>
            {erro ? 'Não reconhecemos o edital. Cole o link da página de edital no PNCP ou o número de controle completo.' : 'Exemplo: 12345678000190-1-000123/2026.'}
          </p>
        </div>
        <Button type="submit" className="sm:mt-[26px]">Abrir análise <ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>
      </form>
    </Card>
    <section aria-labelledby="leitor-processos-titulo">
      <h2 id="leitor-processos-titulo" className="mb-2 text-lg font-semibold">Escolher entre meus processos</h2>
      {processos.isLoading ? <Carregando texto="Buscando seus processos…" /> : processos.isError ?
        <Card className="space-y-2 p-4"><p role="alert" className="text-sm">Não foi possível carregar os processos. Você ainda pode abrir um edital pelo link ou número.</p>
          <Button type="button" tamanho="sm" variante="contorno" onClick={() => void processos.refetch()}>Tentar novamente</Button></Card>
      : <>
        {(lista.length > 0 || consulta) && <div className="mb-3 max-w-lg">
          <label className="mb-1 block text-sm" htmlFor="leitor-busca">Buscar pelo número, objeto ou órgão</label>
          <Input id="leitor-busca" type="search" value={consulta} onChange={e => { setConsulta(e.target.value); setLimite(LOTE) }} />
        </div>}
        {lista.length ? <>
          <Card><ul className="divide-y">{lista.slice(0, limite).map(p => <li key={p.id}>
            <Link to={p.rota} className="flex items-center gap-3 p-4 hover:bg-muted/40 focus-visible:outline-primary">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium">{p.numero ? `${p.numero} · ` : ''}{p.objeto || 'Objeto não informado'}</span>
                <span className="block break-words text-xs text-muted-foreground">{p.orgao_nome ? `${p.orgao_nome} · ` : ''}{p.controle}</span>
              </span>
              <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
            </Link>
          </li>)}</ul></Card>
          {lista.length > limite && <Button className="mt-3" type="button" variante="contorno" onClick={() => setLimite(n => n + LOTE)}>Mostrar mais processos</Button>}
        </> : <Vazio icone={FileSearch} titulo={consulta ? 'Nenhum processo corresponde à busca' : 'Nenhum processo com edital do PNCP'} texto={consulta ? 'Tente buscar por outro número, objeto ou órgão.' : 'Abra um edital pelo link ou número de controle acima.'} />}
      </>}
    </section>
  </>
}
