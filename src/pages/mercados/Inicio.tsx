import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckCircle2, Clock, Landmark, Lock } from 'lucide-react'
import { useOrg } from '@/providers/OrgProvider'
import { contratarMercado, resumoFontes, rotaMercado, useCatalogoMercados, type Modulo } from '@/lib/mercados'
import { formatarData, formatarMoeda } from '@/lib/format'
import { Aviso, Badge, Button, Card, Carregando } from '@/components/ui'

/** Vitrine dos mercados: o que já contratei, o que posso contratar e de onde vêm os dados de cada um. */
export default function MercadosInicio() {
  const { org, podeAdministrar } = useOrg()
  const qc = useQueryClient()
  const q = useCatalogoMercados(org?.id)
  const [ocupado, setOcupado] = useState('')
  const mercados = q.data ?? []
  const meus = mercados.filter((m) => m.acesso), outros = mercados.filter((m) => !m.acesso)

  async function contratar(id: string) {
    setOcupado(id)
    try { await contratarMercado(org!.id, id) } catch (e) { toast.error(e instanceof Error ? e.message : 'Falha ao iniciar o pagamento') } finally { setOcupado('') }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Mercados especializados</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Veículos, imóveis, leilões e outros segmentos, com dados vindos direto das fontes de origem, como os leilões da Receita Federal e a lista oficial de imóveis da Caixa. Cada mercado é contratado à parte do plano de licitações.</p>
      </div>
      {q.isLoading && <Carregando />}
      {q.isError && <Aviso>{q.error.message}</Aviso>}
      {q.isSuccess && !mercados.length && <Card className="p-6 text-sm text-muted-foreground">Nenhum mercado disponível no momento.</Card>}

      {meus.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Meus mercados</h2>
          <div className="grid gap-4 sm:grid-cols-2">{meus.map((m) => <CartaoMercado key={m.id} m={m} />)}</div>
        </section>
      )}

      {outros.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{meus.length ? 'Outros mercados' : 'Mercados disponíveis'}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {outros.map((m) => (
              <CartaoMercado key={m.id} m={m}>
                <p className="text-sm font-medium">{m.venda_ativa && m.preco_centavos ? `${formatarMoeda(m.preco_centavos / 100)} por ${m.dias} dias · pagamento único` : 'Fale com o suporte para contratar'}</p>
                {m.venda_ativa && m.preco_centavos != null && (podeAdministrar
                  ? <Button className="w-full" carregando={ocupado === m.id} onClick={() => contratar(m.id)}>Contratar</Button>
                  : <p className="text-xs text-muted-foreground">Peça ao dono ou administrador da conta para contratar.</p>)}
              </CartaoMercado>
            ))}
          </div>
        </section>
      )}
      {q.isSuccess && <Button variante="contorno" onClick={() => qc.invalidateQueries({ queryKey: ['mercados-catalogo'] })}>Atualizar meu acesso</Button>}
    </div>
  )
}

function CartaoMercado({ m, children }: { m: Modulo; children?: React.ReactNode }) {
  const r = resumoFontes(m.fontes)
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-lg font-semibold">{m.nome}</h3>
        {m.estado === 'em_breve' ? <Badge cor="amarelo"><Clock className="mr-1 inline h-3.5 w-3.5" />Em breve</Badge> : m.acesso ? <Badge cor="verde"><CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />{m.estado === 'liberado' || !m.venda_ativa ? 'Liberado' : 'Contratado'}</Badge> : <Badge><Lock className="mr-1 inline h-3.5 w-3.5" />Não contratado</Badge>}
      </div>
      <p className="text-sm text-muted-foreground">{m.descricao}</p>
      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
        {r.provedores.length
          ? <>
              <p className="flex items-center gap-1.5 font-medium"><Landmark className="h-4 w-4 text-primary" />{r.provedores.join(', ')}</p>
              <p className="mt-1 text-xs text-muted-foreground">{r.pronto ? `${r.anuncios.toLocaleString('pt-BR')} anúncios${r.atualizado ? ` · atualizado em ${formatarData(r.atualizado)}` : ''}` : 'Primeira carga em andamento'}</p>
            </>
          : <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="h-4 w-4" />Plataformas de origem em integração</p>}
      </div>
      <div className="mt-auto space-y-2 pt-1">
        {m.estado === 'em_breve' ? <p className="text-sm text-muted-foreground">Em breve neste mercado. Avisaremos quando abrir.</p> : m.acesso ? <Link to={rotaMercado(m.id)}><Button className="w-full">Abrir mercado</Button></Link> : children}
      </div>
    </Card>
  )
}
