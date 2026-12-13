import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Lock, Package, Sparkles } from 'lucide-react'
import { Badge, Button, Card, Carregando, IconeAnimado, Vazio } from '@/components/ui'
import IconePortal from '@/components/IconePortal'
import ContagemDisputa from '@/components/ContagemDisputa'
import CategoriasObjeto from '@/components/CategoriasObjeto'
import { buscarCompra } from '@/lib/importarOportunidade'
import { consultarItens, nomeModoDisputa } from '@/lib/filtrosOportunidades'
import { codigoComprasnet, portalCompra } from '@/lib/portais'
import { formatarMoeda } from '@/lib/format'
import { useAuth } from '@/providers/AuthProvider'
import { useDiasTeste } from '@/hooks/useDiasTeste'

const ITENS_VISIVEIS = 8

/**
 * Vitrine pública da oportunidade compartilhada: só o resumo que atrai (órgão, objeto, valores, data e itens),
 * sem arquivos, link do portal, concorrentes nem ferramentas. O resto fica para quem entra no LicitaForce.
 */
export default function OportunidadePublica() {
  const { cnpj = '', ano = '', seq = '' } = useParams()
  const { user } = useAuth()
  const dias = useDiasTeste()
  const [todos, setTodos] = useState(false)
  const valida = /^\d{14}$/.test(cnpj) && /^\d{4}$/.test(ano) && /^\d+$/.test(seq)
  const q = useQuery({ queryKey: ['oportunidade', cnpj, ano, seq], enabled: valida, queryFn: ({ signal }) => buscarCompra(cnpj, ano, seq, signal), staleTime: 300_000, retry: 1 })
  const compra = q.data
  const itens = useQuery({ queryKey: ['itens-publicos', compra?.numeroControlePNCP], enabled: !!compra, queryFn: ({ signal }) => consultarItens(compra!, signal), staleTime: 300_000, retry: 1 })

  const rotaApp = `/app/oportunidades/${cnpj}/${ano}/${seq}`
  const voltar = encodeURIComponent(rotaApp)
  const textoCadastro = dias > 0 ? `Criar conta grátis por ${dias} dias` : 'Criar conta'

  const acoes = user ? (
    <Link to={rotaApp}><Button><ArrowRight className="h-4 w-4" />Abrir no LicitaForce</Button></Link>
  ) : (
    <div className="flex flex-wrap justify-center gap-2">
      <Link to={`/cadastro?voltar=${voltar}`}><Button><Sparkles className="h-4 w-4" />{textoCadastro}</Button></Link>
      <Link to={`/entrar?voltar=${voltar}`}><Button variante="contorno">Já tenho conta</Button></Link>
    </div>
  )

  let corpo
  if (!valida) corpo = <Vazio titulo="Oportunidade não encontrada" texto="O endereço compartilhado está incompleto." />
  else if (!compra) corpo = q.isError
    ? <Vazio titulo="Não foi possível abrir a oportunidade" texto={(q.error as Error).message} acao={<Button variante="contorno" onClick={() => q.refetch()}>Tentar novamente</Button>} />
    : <Carregando texto="Carregando oportunidade…" />
  else {
    const [portalId, portalNome] = portalCompra(compra)
    const modo = nomeModoDisputa(compra.modoDisputaId)
    const lista = itens.data ?? []
    const visiveis = todos ? lista : lista.slice(0, ITENS_VISIVEIS)
    corpo = (
      <>
        <Card className="mb-5 p-5 text-center sm:p-8">
          <p className="flex items-center justify-center gap-2 text-sm font-semibold text-muted-foreground"><IconePortal id={portalId} nome={portalNome} className="h-5 w-5" />{portalNome}</p>
          <h1 className="mt-1 text-lg font-bold sm:text-2xl">{compra.modalidadeNome} Nº {codigoComprasnet(compra)?.numero ?? compra.numeroCompra}</h1>
          <p className="mt-1 text-sm font-semibold uppercase text-muted-foreground">{compra.orgaoEntidade.razaoSocial} · {compra.unidadeOrgao.municipioNome}/{compra.unidadeOrgao.ufSigla}</p>
          <p className="mx-auto mt-4 max-w-4xl whitespace-pre-wrap break-words text-sm font-medium sm:text-base">{compra.objetoCompra}</p>
          <CategoriasObjeto objeto={compra.objetoCompra} className="mt-3 justify-center" />
          {compra.valorTotalEstimado ? (
            <p className="mt-5 text-3xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400 sm:text-4xl">{formatarMoeda(compra.valorTotalEstimado)}<span className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">valor total estimado</span></p>
          ) : <Badge className="mt-4">Valor não divulgado</Badge>}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {lista.length > 0 && <Badge cor="azul">{lista.length} {lista.length === 1 ? 'item' : 'itens'}</Badge>}
            {compra.srp && <Badge cor="amarelo">Registro de preço</Badge>}
            {modo && <Badge>{modo}</Badge>}
          </div>
          {compra.dataEncerramentoProposta && <ContagemDisputa data={compra.dataEncerramentoProposta} className="mt-4 justify-center" />}
          <div className="mt-6">{acoes}</div>
        </Card>

        <section className="mb-5">
          <h2 className="mb-3 text-lg font-semibold">Itens e valores de referência</h2>
          {itens.isLoading ? <Carregando texto="Carregando itens…" /> : !lista.length ? (
            <Card className="p-5 text-sm text-muted-foreground">Os itens desta licitação estão disponíveis no LicitaForce.</Card>
          ) : (
            <Card className="divide-y">
              {visiveis.map((i) => (
                <div key={i.numeroItem} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{i.numeroItem}</span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-medium">{i.descricao || 'Item sem descrição'}</p>
                    {i.quantidade != null && <p className="mt-0.5 text-xs text-muted-foreground"><Package className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{i.quantidade.toLocaleString('pt-BR')} {i.unidadeMedida ?? ''}</p>}
                  </div>
                  <div className="text-left sm:text-right">
                    {i.orcamentoSigiloso || i.valorUnitarioEstimado == null ? <span className="text-xs text-muted-foreground">Valor sigiloso</span> : (
                      <>
                        <p className="text-sm font-semibold tabular-nums">{formatarMoeda(i.valorTotal ?? (i.quantidade != null ? i.valorUnitarioEstimado * i.quantidade : i.valorUnitarioEstimado))}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">{formatarMoeda(i.valorUnitarioEstimado)} / un.</p>
                      </>
                    )}
                  </div>
                </div>
              ))}
              {lista.length > ITENS_VISIVEIS && (
                <button type="button" onClick={() => setTodos((v) => !v)} className="w-full p-3 text-sm font-semibold text-primary hover:underline">
                  {todos ? 'Mostrar menos' : `Ver os outros ${lista.length - ITENS_VISIVEIS} itens`}
                </button>
              )}
            </Card>
          )}
        </section>

        <Card className="flex flex-col items-center gap-3 bg-gradient-to-br from-primary/5 to-accent/10 p-6 text-center sm:p-8">
          <Lock className="h-6 w-6 text-primary" />
          <h2 className="text-lg font-semibold">Quer disputar esta licitação?</h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            No LicitaForce você abre o edital completo e os anexos, lê o edital com IA, vê quem costuma disputar e por quanto,
            confere se o órgão paga em dia e recebe os prazos e avisos da disputa.
          </p>
          {acoes}
        </Card>
      </>
    )
  }

  return (
    <div className="min-h-full bg-gradient-to-br from-background via-background to-primary/5">
      <header className="border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-4xl items-center gap-3 px-4">
          <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight" aria-label="LicitaForce – página inicial">
            <IconeAnimado className="h-8 w-8" />
            <span className="text-lg">Licita<span className="text-accent">Force</span></span>
          </Link>
          <div className="ml-auto flex items-center gap-2">
            {user ? <Link to="/app"><Button tamanho="sm" variante="contorno">Meu painel</Button></Link> : (
              <>
                <Link to={`/entrar?voltar=${voltar}`} className="hidden text-sm text-muted-foreground hover:text-foreground sm:inline">Entrar</Link>
                <Link to={`/cadastro?voltar=${voltar}`}><Button tamanho="sm">{dias > 0 ? 'Teste grátis' : 'Criar conta'}</Button></Link>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6 sm:py-10">
        <p className="mb-4 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">Oportunidade de licitação compartilhada pelo LicitaForce</p>
        {corpo}
      </main>
    </div>
  )
}
