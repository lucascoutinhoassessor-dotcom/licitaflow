import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Button, Select } from '@/components/ui'
import HomologacoesConfirmadas from '@/components/HomologacoesConfirmadas'
import { consultarModalidadesEmpresa, type HomologacaoEmpresa, type ModalidadesHomologacoes } from '@/lib/analiseEmpresa'
import { formatarMoeda } from '@/lib/format'

const TIPOS = {
  1: 'Leilão eletrônico', 2: 'Diálogo competitivo', 3: 'Concurso',
  4: 'Concorrência eletrônica', 5: 'Concorrência presencial',
  6: 'Pregão eletrônico', 7: 'Pregão presencial', 8: 'Dispensa de licitação',
  9: 'Inexigibilidade', 10: 'Manifestação de interesse', 11: 'Pré-qualificação',
  12: 'Credenciamento', 13: 'Leilão presencial',
} as const
type Filtro = 'geral' | 'desconhecida' | `${keyof typeof TIPOS}`
const chaveControle = (c: string) => c.replace(/-1-0+(?=\d+\/)/, '-1-')
const numero = (n: number) => n.toLocaleString('pt-BR')

export function resumoModalidade(compras: HomologacaoEmpresa[], paginas: ModalidadesHomologacoes[], filtro: Filtro) {
  const modalidades = new Map<string, number | null>(compras.flatMap(c => c.modalidade != null ? [[chaveControle(c.controle), c.modalidade] as const] : []))
  for (const p of paginas) for (const r of p.data) {
    const chave = chaveControle(r.controle)
    const anterior = modalidades.get(chave)
    const confirmada = typeof r.modalidade === 'number' && Object.prototype.hasOwnProperty.call(TIPOS, r.modalidade) ? r.modalidade : null
    modalidades.set(chave, anterior !== undefined && anterior !== confirmada ? null : confirmada)
  }
  const desconhecidas = compras.filter(c => modalidades.has(chaveControle(c.controle)) && modalidades.get(chaveControle(c.controle)) === null).length
  const porConsultar = compras.filter(c => !modalidades.has(chaveControle(c.controle))).length
  const selecionadas = filtro === 'geral' ? compras : compras.filter(c => modalidades.get(chaveControle(c.controle)) === (filtro === 'desconhecida' ? null : Number(filtro)))
  return {
    selecionadas, desconhecidas, porConsultar,
    itens: selecionadas.reduce((n, c) => n + c.itens.length, 0),
    valoresNaoConfirmados: selecionadas.reduce((n, c) => n + c.itens.filter(i => i.valor === null).length, 0),
    valor: selecionadas.reduce((n, c) => n + c.itens.reduce((m, i) => m + (i.valor === null ? 0 : Math.round(i.valor * 100)), 0), 0) / 100,
  }
}

export default function HomologacoesPorModalidade({ org, cnpj, de, ate, compras, incompleto, escopo }: {
  org: string; escopo?: { liberadas: number[]; restrito: boolean; parcial: boolean }; cnpj: string; de: string; ate: string; compras?: HomologacaoEmpresa[]; incompleto: boolean
}) {
  const permitidas = escopo?.liberadas ?? Object.keys(TIPOS).map(Number)
  const restrito = escopo?.restrito ?? false
  const [filtro, setFiltro] = useState<Filtro>('geral')
  const q = useInfiniteQuery({
    queryKey: ['analise-empresa-modalidades', org, permitidas.join(','), cnpj, de, ate],
    queryFn: ({ pageParam, signal }) => consultarModalidadesEmpresa(org, cnpj, de, ate, pageParam, signal),
    enabled: !restrito && filtro !== 'geral' && !!compras?.length, initialPageParam: 1, retry: false, staleTime: 300_000,
    getNextPageParam: (ultima) => ultima.pagina < ultima.totalPaginas ? ultima.pagina + 1 : undefined,
  })
  const r = resumoModalidade(compras ?? [], q.data?.pages ?? [], filtro)
  const parcial = incompleto || !!escopo?.parcial || !!q.data?.pages.some(p => p.incompleto) || r.porConsultar > 0 || (filtro !== 'desconhecida' && r.desconhecidas > 0)
  const nome = filtro === 'desconhecida' ? 'Modalidade não confirmada' : TIPOS[Number(filtro) as keyof typeof TIPOS]
  return <div className="space-y-3">
    <div className="space-y-1">
      <label className="block text-sm font-medium" htmlFor="modalidade-homologacoes">Modalidade das homologações</label>
      <Select id="modalidade-homologacoes" className="w-full sm:max-w-sm" value={filtro} onChange={e => setFiltro(e.target.value as Filtro)} disabled={!compras?.length}>
        <option value="geral">Geral · modalidades liberadas</option>
        {Object.entries(TIPOS).filter(([id]) => permitidas.includes(Number(id))).map(([id, rotulo]) => <option key={id} value={id}>{rotulo}</option>)}
        {!restrito && <option value="desconhecida">Modalidade não confirmada</option>}
      </Select>
      <p className="text-xs text-muted-foreground">O filtro vale para as homologações confirmadas. Homologação não representa toda a participação da empresa.</p>
    </div>
    {filtro === 'geral' ? <HomologacoesConfirmadas key="geral" compras={compras} incompleto={incompleto || !!escopo?.parcial} /> :
      <div className="space-y-3" aria-label={nome}>
        {!restrito && q.isPending && <p role="status" className="text-sm text-muted-foreground">Conferindo a modalidade das compras…</p>}
        {q.isError && <p role="alert" className="text-sm">{q.error.message} <button type="button" className="font-semibold text-primary underline" onClick={() => q.refetch()}>Tentar novamente</button></p>}
        {(restrito || q.data) && <>
          <p className="text-xs text-muted-foreground" aria-live="polite">{numero((compras?.length ?? 0) - r.porConsultar)} de {numero(compras?.length ?? 0)} compras consultadas.{r.desconhecidas > 0 && ` ${numero(r.desconhecidas)} sem modalidade confirmada.`}{parcial && ' Cobertura parcial.'}</p>
          {r.selecionadas.length ? <>
            <dl className="grid grid-cols-2 gap-2 rounded-lg border p-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">Compras no recorte</dt><dd className="font-semibold">{numero(r.selecionadas.length)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Itens homologados</dt><dd className="font-semibold">{numero(r.itens)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Valor confirmado dos itens</dt><dd className="font-semibold">{r.itens === r.valoresNaoConfirmados ? 'Não confirmado' : formatarMoeda(r.valor)}</dd>{r.valoresNaoConfirmados > 0 && <span className="text-xs text-muted-foreground">{numero(r.valoresNaoConfirmados)} sem valor confirmado</span>}</div>
            </dl>
            <HomologacoesConfirmadas key={filtro} compras={r.selecionadas} incompleto={parcial} />
          </> : <p className="text-sm text-muted-foreground">{filtro === 'desconhecida' ? 'Nenhuma compra ficou sem modalidade entre as já consultadas.' : `Nenhuma homologação confirmada em ${nome} entre as compras já consultadas.`}{parcial && ' Isso não confirma ausência no período.'}</p>}
          {q.hasNextPage && <Button tamanho="sm" variante="contorno" carregando={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Conferir mais compras</Button>}
          {r.desconhecidas > 0 && !q.hasNextPage && !q.isError && <button type="button" disabled={q.isFetching} className="text-sm font-semibold text-primary underline" onClick={() => q.refetch()}>Reconferir modalidades não confirmadas</button>}
        </>}
      </div>}
  </div>
}
