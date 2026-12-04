import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { rotaOportunidade, type CompraPNCP } from '@/lib/pncp'
import { formatarDataHora, formatarMoeda } from '@/lib/format'
import type { Anuncio, Modulo } from '@/lib/mercados'
import { Aviso, Button, Card, Carregando, Input, Select } from '@/components/ui'

/** Pesquisa dentro de um mercado contratado: anúncios das fontes cadastradas ou licitações do catálogo nacional. */
export function BuscaMercado({ org, modulo, origemInicial, editalNoPncp }: { org: string; modulo: Modulo; origemInicial?: 'anuncios' | 'editais'; editalNoPncp?: boolean }) {
  const [origem, setOrigem] = useState(origemInicial ?? (modulo.fontes.length ? 'anuncios' : 'editais'))
  const [busca, setBusca] = useState(''), [uf, setUf] = useState('')
  const [consulta, setConsulta] = useState({ busca: '', uf: '' }), [pagina, setPagina] = useState(1)
  const r = useQuery({
    queryKey: ['mercados-resultados', org, modulo.id, origem, consulta, pagina],
    enabled: modulo.acesso,
    queryFn: async ({ signal }) => {
      const { data } = await supabase.auth.getSession()
      const res = await fetch('/api/oportunidades?acao=turso-mercado', {
        method: 'POST', signal,
        headers: { Authorization: `Bearer ${data.session?.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ org, modulo: modulo.id, origem, ...consulta, pagina }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error ?? 'Falha na consulta')
      return j as { anuncios?: Anuncio[]; data?: CompraPNCP[]; total?: number; totalRegistros?: number }
    },
  })
  const total = r.data?.total ?? r.data?.totalRegistros ?? 0
  const paginas = Math.ceil(total / 20)

  return (
    <section className="space-y-4">
      <Card className="space-y-3 p-4">
        <form className="grid gap-2 sm:grid-cols-[1fr_7rem_auto]" onSubmit={(e) => { e.preventDefault(); setConsulta({ busca, uf }); setPagina(1) }}>
          <Input aria-label="Pesquisar neste mercado" value={busca} maxLength={80} placeholder="Palavra-chave (ex.: apartamento, caminhão, sucata)" onChange={(e) => setBusca(e.target.value)} />
          <Input aria-label="UF" maxLength={2} placeholder="UF" value={uf} onChange={(e) => setUf(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
          <Button>Pesquisar</Button>
        </form>
        <Select aria-label="Origem das oportunidades" value={origem} onChange={(e) => { setOrigem(e.target.value as 'anuncios' | 'editais'); setPagina(1) }}>
          <option value="anuncios">Anúncios e leilões das fontes cadastradas</option>
          <option value="editais">Licitações públicas deste segmento</option>
        </Select>
        {origem === 'anuncios' && (modulo.fontes.length
          ? <p className="text-xs text-muted-foreground">{modulo.fontes.length} {modulo.fontes.length === 1 ? 'fonte atualizada' : 'fontes atualizadas'} diariamente · {modulo.fontes.reduce((n, f) => n + f.registros, 0).toLocaleString('pt-BR')} anúncios na última coleta</p>
          : <Aviso tipo="info">Este mercado ainda não tem uma fonte de anúncios. Consulte as licitações públicas do segmento.</Aviso>)}
      </Card>

      {r.isLoading && <Carregando />}
      {r.isError && <Aviso>{r.error.message}</Aviso>}
      {r.isSuccess && <p className="text-sm text-muted-foreground">{total.toLocaleString('pt-BR')} oportunidades nesta consulta</p>}

      <div className="grid gap-3 lg:grid-cols-2">
        {r.data?.anuncios?.map((a) => (
          <Card key={a.fonte + a.chave} className="min-w-0 space-y-2 p-4">
            <a href={a.url} target="_blank" rel="noopener noreferrer" className="break-words font-semibold text-primary hover:underline">{a.titulo}</a>
            <p className="line-clamp-3 break-words text-sm">{a.descricao}</p>
            <p className="text-sm">{[a.cidade && `${a.cidade}/${a.uf}`, a.valor != null ? formatarMoeda(a.valor) : 'Valor não divulgado', a.modalidade].filter(Boolean).join(' · ')}</p>
            <p className="text-xs text-muted-foreground">Fonte: {a.fonte} · Data da fonte: {a.data_fonte ?? 'não informada'} · Consultado em {formatarDataHora(a.coletado_em)}</p>
          </Card>
        ))}
        {r.data?.data?.map((c) => (
          <Card key={c.numeroControlePNCP} className="min-w-0 space-y-2 p-4">
            {editalNoPncp
              // Na área de Mercados o cliente pode não ter o plano de licitações: o edital abre no PNCP.
              ? <a href={`https://pncp.gov.br/app/editais/${c.orgaoEntidade.cnpj}/${c.anoCompra}/${c.sequencialCompra}`} target="_blank" rel="noopener noreferrer" className="break-words font-semibold text-primary hover:underline">{c.objetoCompra}</a>
              : <Link to={rotaOportunidade(c)} state={{ compra: c }} className="break-words font-semibold text-primary hover:underline">{c.objetoCompra}</Link>}
            <p className="text-sm">{c.orgaoEntidade.razaoSocial} · {c.unidadeOrgao.municipioNome}/{c.unidadeOrgao.ufSigla}</p>
            <p className="text-sm">{c.valorTotalEstimado ? formatarMoeda(c.valorTotalEstimado) : 'Valor não divulgado'}</p>
          </Card>
        ))}
      </div>

      {paginas > 1 && (
        <div className="flex items-center justify-between gap-2">
          <Button variante="contorno" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>Anterior</Button>
          <span className="text-sm">{pagina} / {paginas}</span>
          <Button variante="contorno" disabled={pagina >= paginas} onClick={() => setPagina((p) => p + 1)}>Próxima</Button>
        </div>
      )}
    </section>
  )
}
