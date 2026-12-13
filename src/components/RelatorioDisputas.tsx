import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useOrg } from '@/providers/OrgProvider'
import { useAuth } from '@/providers/AuthProvider'
import { useModulos } from '@/hooks/useModulos'
import { modalidadesLiberadas } from '@/lib/filtrosLiberacao'
import { analisarEmpresa } from '@/lib/analiseEmpresa'
import { RECURSO_PARTICIPACOES_EMPRESA } from '@/lib/participacoesEmpresa'
import { periodoRecenteEmpresa } from '@/lib/periodoEmpresa'
import { chaveRelatorioDisputas, cnpjDoRelatorio, homologacoesRelatorio, periodoDisputasValido, type PeriodoDisputas } from '@/lib/relatorioDisputas'
import { formatarCnpj } from '@/lib/format'
import { Button, Card, Carregando, Input } from '@/components/ui'
import HistoricoParticipacoesEmpresa from '@/components/HistoricoParticipacoesEmpresa'
import VinculosRelatorioDisputas from '@/components/VinculosRelatorioDisputas'
import HomologacoesConfirmadas from '@/components/HomologacoesConfirmadas'
import type { Empresa } from '@/types/db'

export default function RelatorioDisputas() {
  const { org, empresa, empresas } = useOrg()
  const { user } = useAuth()
  const { estados, estado } = useModulos()
  if (!org || org.suspensa || !user || estados?.['analise-empresas'] !== 'liberado') return null
  const modalidades = modalidadesLiberadas(estados).map(Number).sort((a,b) => a-b)
  const opcoes = (empresa ? [empresa] : empresas).filter(e => cnpjDoRelatorio(e, org.id, e.id))
  return <ConsultaRelatorio key={JSON.stringify([user.id,org.id,empresa?.id,modalidades])}
    user={user.id} org={org.id} opcoes={opcoes} modalidades={modalidades} contratosLiberados={estado('/app/contratos') === 'liberado'}
    participacoes={modalidades.length === 13 && estados[RECURSO_PARTICIPACOES_EMPRESA] === 'liberado'} />
}

function ConsultaRelatorio({ user, org, opcoes, modalidades, participacoes, contratosLiberados }: {
  user: string; org: string; opcoes: Empresa[]; modalidades: number[]; participacoes: boolean; contratosLiberados: boolean
}) {
  const [empresaId, setEmpresaId] = useState(opcoes.length === 1 ? opcoes[0].id : '')
  const [rascunho, setRascunho] = useState(() => periodoRecenteEmpresa(1))
  const [periodo, setPeriodo] = useState<PeriodoDisputas | null>(null)
  const ateHoje = periodoRecenteEmpresa(0).ate
  const cnpj = cnpjDoRelatorio(opcoes.find(e => e.id === empresaId), org, empresaId)
  const valido = periodoDisputasValido(rascunho, ateHoje)
  const escopo = modalidades.join(',')
  const q = useQuery({
    queryKey: chaveRelatorioDisputas('homologacoes', user, org, empresaId, cnpj ?? '', periodo ?? {de:'',ate:''}, escopo),
    enabled: !!cnpj && !!periodo && modalidades.length > 0,
    retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!cnpj || !periodo) throw new Error('Escolha uma empresa e um período.')
      const resultado = await analisarEmpresa(org, cnpj, periodo.de, periodo.ate, signal)
      return homologacoesRelatorio(resultado, { cnpj, periodo, modalidades })
    },
  })
  return <section className="mt-6 space-y-3" aria-label="Disputas e vitórias">
    <Card className="space-y-3 p-5">
      <h2 className="font-semibold">Disputas e vitórias por CNPJ</h2>
      <p className="text-sm text-muted-foreground">Consulte participações identificadas e itens com homologação confirmada. As consultas têm coberturas diferentes: uma não é somada à outra e não permite calcular derrotas ou taxa de vitória.</p>
      {!opcoes.length ? <p className="text-sm">Cadastre ou selecione uma empresa ativa com CNPJ para consultar.</p> :
        !modalidades.length ? <p className="text-sm">Nenhuma modalidade liberada para esta organização.</p> :
        <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
          e.preventDefault()
          if (valido && cnpj) {
            if (periodo?.de === rascunho.de && periodo.ate === rascunho.ate) void q.refetch()
            else setPeriodo(rascunho)
          }
        }}>
          <label className="min-w-0 text-sm">
            <span className="mb-1 block font-medium">Empresa</span>
            <select className="h-10 w-full rounded-md border border-input bg-background px-2" value={cnpj ? empresaId : ''} onChange={e => { setEmpresaId(e.target.value); setPeriodo(null) }}>
              <option value="">Selecione uma empresa</option>
              {opcoes.map(e => <option key={e.id} value={e.id}>{e.nome_fantasia || e.razao_social} · {formatarCnpj(e.cnpj)}</option>)}
            </select>
          </label>
          <label className="text-sm"><span className="mb-1 block font-medium">De</span><Input type="date" value={rascunho.de} required max={rascunho.ate || ateHoje}
            onChange={e => setRascunho({ ...rascunho, de: e.target.value })} /></label>
          <label className="text-sm"><span className="mb-1 block font-medium">Até</span><Input type="date" value={rascunho.ate} required min={rascunho.de} max={ateHoje}
            onChange={e => setRascunho({ ...rascunho, ate: e.target.value })} /></label>
          <Button type="submit" disabled={!cnpj || !valido} carregando={q.isFetching}>Consultar</Button>
          {!valido && <p className="w-full text-xs">Informe um período válido de até 6 anos, sem datas futuras.</p>}
        </form>}
      {cnpj && periodo && <p className="text-xs text-muted-foreground">Recorte consultado: {periodo.de.split('-').reverse().join('/')} a {periodo.ate.split('-').reverse().join('/')}.</p>}
    </Card>
    {!!cnpj && !!periodo && modalidades.length > 0 && <>
      {participacoes && <HistoricoParticipacoesEmpresa org={org} cnpj={cnpj} de={periodo.de} ate={periodo.ate}
        onPeriodo={p => { if (periodoDisputasValido(p, ateHoje)) { setRascunho(p); setPeriodo(p) } }} />}
      <Card className="space-y-3 p-5">
        <h3 className="font-semibold">Compras e itens com homologação confirmada</h3>
        <p className="text-sm text-muted-foreground">A data é a da homologação do item. O valor homologado não representa contrato assinado, faturamento nem receita recebida.</p>
        {q.isPending ? <Carregando texto="Consultando homologações…" /> : q.isError ?
          <p className="text-sm">Não foi possível confirmar as homologações neste recorte. <button type="button" className="underline" onClick={() => void q.refetch()}>Tentar novamente</button></p> :
          q.data.compras.length ? <>
            <p className="text-sm font-medium">{q.data.compras.length.toLocaleString('pt-BR')} compra(s) · {q.data.itens.toLocaleString('pt-BR')} item(ns) confirmado(s){q.data.parcial ? ' · consulta parcial' : ''}</p>
            <HomologacoesConfirmadas key={q.dataUpdatedAt} compras={q.data.compras} incompleto={q.data.parcial}
              acoesCompra={contratosLiberados ? c => <VinculosRelatorioDisputas key={c.controle} user={user} org={org} empresa={empresaId} controle={c.controle} /> : undefined} />
          </> : <p className="text-sm">Nenhuma homologação confirmada nos dados consultados{q.data.parcial ? ' (consulta parcial)' : ''}. Isso não comprova ausência de vitórias.</p>}
      </Card>
    </>}
  </section>
}
