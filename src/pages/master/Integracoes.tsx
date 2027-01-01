import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import CoberturaOportunidades from '@/components/CoberturaOportunidades'
import StatusColeta from '@/components/StatusColeta'
import { useQuery } from '@tanstack/react-query'
import { Aviso, Badge, Button, CabecalhoPagina, Card, Carregando } from '@/components/ui'
import { InstalarApp } from '@/components/InstalarApp'
import { pagamentoAPI, NOMES_GATEWAY } from '@/lib/pagamentos'
import { AsaasConfig } from '@/components/AsaasConfig'
import { CallbotaiConfig } from '@/components/CallbotaiConfig'
import { EmailConfig } from '@/components/EmailConfig'
import TursoStatus from '@/components/TursoStatus'
import PreviaCargaMercado from '@/components/PreviaCargaMercado'
import AtualizacaoDadosMercado from '@/components/AtualizacaoDadosMercado'
import VigiaCargas from '@/components/VigiaCargas'

export default function Integracoes() {
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#asaas' || hash === '#smtp') document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash])
  const q=useQuery({queryKey:['gateways-config'],queryFn:()=>pagamentoAPI({acao:'configuracao'}),retry:false})
  return <><CabecalhoPagina titulo="Integrações e aplicativo" descricao="Gateway de assinaturas, links avulsos, coletor de editais e aplicativo. Credenciais ficam só no servidor."/>
    <TursoStatus/>
    {import.meta.env.VITE_MERCADO_CARGA_DINAMICA==='1' ? <AtualizacaoDadosMercado/> : <PreviaCargaMercado/>}
    <VigiaCargas/>
    <div id="asaas" className="mb-6 scroll-mt-24"><AsaasConfig/></div>
    <div className="mb-6"><CallbotaiConfig/></div>
    <div id="smtp" className="mb-6 scroll-mt-24"><EmailConfig/></div>
    <CoberturaOportunidades/>
    <h2 className="mb-3 font-semibold">Links de cobrança avulsa</h2>
    {q.isLoading && <Carregando/>}{q.isError && <Aviso>{q.error.message} <button className="underline" onClick={()=>q.refetch()}>Consultar novamente</button></Aviso>}
    <div className="grid gap-4 sm:grid-cols-2">{q.data?.gateways?.map((g:{id:string;credenciais:boolean;habilitado:boolean;configurado:boolean})=><Card key={g.id} className="space-y-3 p-5"><h2 className="font-semibold">{NOMES_GATEWAY[g.id]}</h2><Badge cor={g.credenciais && g.habilitado && g.configurado?'verde':'amarelo'}>{g.credenciais && g.habilitado && g.configurado?'Configuração disponível':'Ativação pendente'}</Badge><ul className="space-y-1 text-sm text-muted-foreground"><li>Credenciais: {g.credenciais?'Presentes':'Ausentes'}</li><li>Gateway: {g.habilitado?'Habilitado':'Desabilitado'}</li><li>Servidor: {g.configurado?'Configurado':'Configuração pendente'}</li></ul><p className="text-xs text-muted-foreground">A presença das variáveis não comprova autorização da conta. Valide uma transação no ambiente de teste antes de habilitar cobranças reais.</p></Card>)}</div>
    <StatusColeta/>
    <InstalarApp/>
    <Button className="mt-5" variante="contorno" onClick={()=>q.refetch()}>Atualizar status</Button>
  </>
}
