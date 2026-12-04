import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckCircle2, Lock } from 'lucide-react'
import { useOrg } from '@/providers/OrgProvider'
import { contratarMercado, MERCADO_DAS_LICITACOES, rotaMercado, useCatalogoMercados } from '@/lib/mercados'
import { formatarMoeda } from '@/lib/format'
import { Aviso, Badge, Button, Card, Carregando } from '@/components/ui'

/** Vitrine dos mercados: os contratados abrem direto; os demais mostram preço e como contratar. */
export default function MercadosInicio() {
  const { org, podeAdministrar } = useOrg()
  const qc = useQueryClient()
  const q = useCatalogoMercados(org?.id)
  const [ocupado, setOcupado] = useState('')
  const mercados = (q.data ?? []).filter((m) => m.id !== MERCADO_DAS_LICITACOES)

  async function contratar(id: string) {
    setOcupado(id)
    try { await contratarMercado(org!.id, id) } catch (e) { toast.error(e instanceof Error ? e.message : 'Falha ao iniciar o pagamento') } finally { setOcupado('') }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Mercados especializados</h1>
        <p className="mt-1 text-sm text-muted-foreground">Imóveis, leilões e outros segmentos, contratados à parte do plano de licitações. Cada mercado tem o seu acesso.</p>
      </div>
      {q.isLoading && <Carregando />}
      {q.isError && <Aviso>{q.error.message}</Aviso>}
      {q.isSuccess && !mercados.length && <Card className="p-6 text-sm text-muted-foreground">Nenhum mercado disponível no momento. Eles são abertos pelo administrador da plataforma.</Card>}
      <div className="grid gap-4 sm:grid-cols-2">
        {mercados.map((m) => (
          <Card key={m.id} className="flex flex-col gap-3 p-5">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-lg font-semibold">{m.nome}</h2>
              {m.acesso ? <Badge cor="verde"><CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />Contratado</Badge> : <Badge><Lock className="mr-1 inline h-3.5 w-3.5" />Não contratado</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">{m.descricao}</p>
            <p className="text-xs text-muted-foreground">{m.fontes.length ? `${m.fontes.length} fontes de anúncios · ${m.fontes.reduce((n, f) => n + f.registros, 0).toLocaleString('pt-BR')} registros na última coleta` : 'Licitações públicas do segmento, atualizadas todos os dias.'}</p>
            <div className="mt-auto space-y-2 pt-2">
              {m.acesso
                ? <Link to={rotaMercado(m.id)}><Button className="w-full">Abrir mercado</Button></Link>
                : <>
                    <p className="text-sm font-medium">{m.venda_ativa && m.preco_centavos ? `${formatarMoeda(m.preco_centavos / 100)} por ${m.dias} dias · pagamento único` : 'Fale com o suporte para contratar'}</p>
                    {m.venda_ativa && m.preco_centavos && (podeAdministrar
                      ? <Button className="w-full" carregando={ocupado === m.id} onClick={() => contratar(m.id)}>Contratar</Button>
                      : <p className="text-xs text-muted-foreground">Peça ao dono ou administrador da conta para contratar.</p>)}
                    <p className="text-xs text-muted-foreground">O acesso é liberado assim que o pagamento é confirmado. Sem renovação automática.</p>
                  </>}
            </div>
          </Card>
        ))}
      </div>
      {q.isSuccess && <Button variante="contorno" onClick={() => qc.invalidateQueries({ queryKey: ['mercados-catalogo'] })}>Atualizar meu acesso</Button>}
    </div>
  )
}
