import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarClock, FileCheck2, FilePenLine, FileText, FolderOpen, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import MenuFiltros, { ChipFiltro, SecaoFiltro } from '@/components/MenuFiltros'
import { toast } from 'sonner'
import { Button, CabecalhoPagina, Card, Carregando, Input, Modal, Select, Vazio } from '@/components/ui'
import { BadgeValidade } from '@/components/Situacoes'
import { DocumentoForm, abrirArquivo } from '@/components/DocumentoForm'
import { GerarDocumento } from '@/components/GerarDocumento'
import { IconeFuncionalidade } from '@/components/IconeFuncionalidade'
import { CATEGORIAS_DOC, situacaoValidade } from '@/lib/dominio'
import { formatarData } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import { useLista, useNomeEmpresa, useSalvar } from '@/hooks/useDados'
import { useOrg } from '@/providers/OrgProvider'
import { RecursoLiberado } from '@/components/RecursoLiberado'
import { useRecursos } from '@/hooks/useModulos'
import { categoriasGeracaoDocumento } from '@/lib/recursosDocumentais'
import { conferirCertidoes } from '@/lib/conferenciaCertidoes'
import type { Documento } from '@/types/db'

export default function Documentos() {
  const { org, podeEditar, empresa, empresas } = useOrg()
  const { estado } = useRecursos()
  const categoriasGeracao = categoriasGeracaoDocumento(estado)
  const podeGerar = podeEditar && categoriasGeracao.alguma && estado('recurso-gerar-propostas-declaracoes') === 'liberado'
  const [gerando, setGerando] = useState(false)
  const nomeEmpresa = useNomeEmpresa()
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [situacao, setSituacao] = useState('')
  const [editando, setEditando] = useState<Documento | 'novo' | null>(null)
  // Documentos da empresa (os anexos de processo ficam dentro de cada processo)
  const q = useLista<Documento>('documentos', { filtro: (x) => x.is('processo_id', null).or('tipo.is.null,and(tipo.neq.modelo_padronizado,tipo.neq.identidade_proposta)'), chave: ['empresa'], ordem: ['validade', true] })
  const recursoEdicao = editando === 'novo' ? 'recurso-cadastrar-documento' : 'recurso-editar-documento'
  const podeAbrirFormulario = podeEditar && estado(recursoEdicao) === 'liberado'
  useEffect(() => {
    if (!podeGerar) setGerando(false)
    if (!podeAbrirFormulario) setEditando(null)
  }, [podeGerar, podeAbrirFormulario])
  const { excluir } = useSalvar('documentos')
  const mostrarEmpresa = !empresa && empresas.length > 1

  const docs = useMemo(() => q.data ?? [], [q.data])
  const empresaConferencia = empresa ?? (empresas.length === 1 ? empresas[0] : null)
  const conferencia = org && empresaConferencia && q.isSuccess
    ? conferirCertidoes(docs, org.id, empresaConferencia.id)
    : []
  const rotulosConferencia = {
    nao_identificada: 'Não identificada', sem_arquivo: 'Sem arquivo', sem_validade: 'Conferir validade',
    vencido: 'Data vencida', vence_em_breve: 'Vence em breve', valido: 'Data vigente',
  }
  const vencidos = docs.filter((d) => situacaoValidade(d.validade) === 'vencido').length
  const vencendo = docs.filter((d) => situacaoValidade(d.validade) === 'vence_em_breve').length

  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return docs.filter(
      (d) =>
        (!categoria || d.categoria === categoria) &&
        (!situacao || situacaoValidade(d.validade) === situacao) &&
        (!t || `${d.nome} ${d.numero}`.toLowerCase().includes(t)),
    )
  }, [docs, busca, categoria, situacao])

  async function remover(d: Documento) {
    if (!confirm(`Excluir "${d.nome}"? O arquivo anexado também será apagado. Esta ação não pode ser desfeita.`)) return
    if (d.storage_path) await supabase.storage.from('arquivos').remove([d.storage_path])
    await excluir.mutateAsync(d.id)
    toast.success('Documento excluído.')
  }

  return (
    <>
      <CabecalhoPagina
        titulo="Documentos e certidões"
        descricao="Habilitação sempre em dia: cadastre a validade e o LicitaForce avisa antes de vencer."
        acoes={podeEditar && <div className="flex flex-wrap gap-2">{categoriasGeracao.alguma && <RecursoLiberado id="recurso-gerar-propostas-declaracoes"><Button variante="contorno" data-realca-icone onClick={() => setGerando(true)}><IconeFuncionalidade icone={FilePenLine} compacto />{categoriasGeracao.titulo}</Button></RecursoLiberado>}<RecursoLiberado id="recurso-cadastrar-documento"><Button onClick={() => setEditando('novo')}><Plus className="h-4 w-4" /> Novo documento</Button></RecursoLiberado></div>}
      />

      <Card className="mb-4 p-4">
        <details>
          <summary className="cursor-pointer font-medium">Conferir certidões e declarações</summary>
          <p className="mt-3 text-sm text-muted-foreground">
            Certidões são emitidas pelo órgão responsável e guardadas com o arquivo original. Declarações são preparadas pela empresa, com texto editável e logo opcional no gerador, quando liberado.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Esta é uma lista de referência, não um ranking de exigências. Confira cada edital. A situação abaixo usa somente arquivos e datas cadastrados, sem validar autenticidade ou aceitação.
          </p>
          {empresaConferencia == null ? <p className="mt-3 text-sm">Selecione uma empresa para conferir o cofre dela.</p>
            : q.isError ? <p className="mt-3 text-sm">Não foi possível consultar os documentos.</p>
            : !q.isSuccess ? <p className="mt-3 text-sm">Consultando os documentos…</p>
            : <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {conferencia.map(c =>
                <li key={c.nome} className="rounded-md border px-3 py-2 text-sm">
                  <div className="font-medium">{c.nome}</div>
                  <div className="text-xs text-muted-foreground">{rotulosConferencia[c.situacao]}{c.situacao === 'nao_identificada' ? ' nos documentos carregados' : ''}</div>
                </li>)}
            </ul>}
          {podeGerar && categoriasGeracao.declaracoes && (
            <Button className="mt-3" tamanho="sm" variante="contorno" onClick={() => setGerando(true)}>Abrir gerador de declarações</Button>
          )}
        </details>
      </Card>

      {(vencidos > 0 || vencendo > 0) && (
        <Card className="mb-4 flex items-center gap-3 border-warning/30 bg-warning/5 p-4 text-sm">
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning" />
          <div className="flex-1">
            {vencidos > 0 && <strong className="text-destructive">{vencidos} vencido{vencidos > 1 ? 's' : ''}</strong>}
            {vencidos > 0 && vencendo > 0 && ' e '}
            {vencendo > 0 && <strong className="text-warning">{vencendo} vencendo em até 15 dias</strong>}. Renove para não ser inabilitado.
          </div>
          <Button tamanho="sm" variante="contorno" onClick={() => setSituacao(vencidos > 0 ? 'vencido' : 'vence_em_breve')}>Ver</Button>
        </Card>
      )}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar documento" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <MenuFiltros ativos={(categoria ? 1 : 0) + (situacao ? 1 : 0)} aoLimpar={() => { setCategoria(''); setSituacao('') }}>
          <SecaoFiltro icone={CalendarClock} cor="rosa" titulo="Validade" descricao="Situação do documento hoje">
            <div className="grid grid-cols-3 gap-1.5">
              {([['', 'Qualquer'], ['vencido', 'Vencidos'], ['vence_em_breve', 'Vencendo'], ['valido', 'Válidos'], ['sem_validade', 'Sem validade']] as const).map(([k, v]) =>
                <ChipFiltro key={k} ativo={situacao === k} onClick={() => setSituacao(k)} className="rounded-md">{v}</ChipFiltro>)}
            </div>
          </SecaoFiltro>
          <SecaoFiltro icone={FolderOpen} cor="azul" titulo="Categoria" descricao={categoria ? CATEGORIAS_DOC[categoria as keyof typeof CATEGORIAS_DOC] : 'Todas as categorias'}>
            <div className="grid grid-cols-2 gap-1.5">
              <ChipFiltro ativo={!categoria} onClick={() => setCategoria('')} className="rounded-md">Todas</ChipFiltro>
              {Object.entries(CATEGORIAS_DOC).map(([k, v]) => <ChipFiltro key={k} ativo={categoria === k} onClick={() => setCategoria(categoria === k ? '' : k)} className="rounded-md text-center leading-tight">{v}</ChipFiltro>)}
            </div>
          </SecaoFiltro>
        </MenuFiltros>
      </div>

      {q.isLoading ? (
        <Carregando />
      ) : docs.length === 0 ? (
        <Vazio
          icone={FileCheck2}
          titulo="Nenhum documento cadastrado"
          texto="Confira no edital quais certidões se aplicam. Exemplos: CND Federal, FGTS, CNDT, estadual, municipal e falência."
          acao={podeEditar && <RecursoLiberado id="recurso-cadastrar-documento"><Button onClick={() => setEditando('novo')}><Plus className="h-4 w-4" /> Cadastrar certidão</Button></RecursoLiberado>}
        />
      ) : (
        <Card className="divide-y">
          {lista.map((d) => (
            <div key={d.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{d.nome}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {CATEGORIAS_DOC[d.categoria]}
                    {d.numero ? ` · nº ${d.numero}` : ''}
                    {d.validade ? ` · válido até ${formatarData(d.validade)}` : ''}
                    {mostrarEmpresa && d.empresa_id ? ` · ${nomeEmpresa(d.empresa_id)}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 pl-8 sm:pl-0">
                <BadgeValidade validade={d.validade} />
                {d.storage_path && <RecursoLiberado id="recurso-abrir-documento"><Button tamanho="sm" variante="contorno" onClick={() => abrirArquivo(d.storage_path!, d.nome)}>Abrir</Button></RecursoLiberado>}
                {podeEditar && (
                  <>
                    <RecursoLiberado id="recurso-editar-documento"><button onClick={() => setEditando(d)} className="rounded p-1.5 text-muted-foreground hover:bg-muted" aria-label="Editar"><Pencil className="h-4 w-4" /></button></RecursoLiberado>
                    <RecursoLiberado id="recurso-excluir-documento"><button onClick={() => remover(d)} className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label="Excluir"><Trash2 className="h-4 w-4" /></button></RecursoLiberado>
                  </>
                )}
              </div>
            </div>
          ))}
          {lista.length === 0 && <div className="p-8 text-center text-sm text-muted-foreground">Nenhum documento com esses filtros.</div>}
        </Card>
      )}

      <Modal aberto={gerando && podeGerar} aoFechar={() => setGerando(false)} titulo={categoriasGeracao.titulo} largo>{gerando && podeGerar && <GerarDocumento key={org?.id} />}</Modal>
      <Modal aberto={!!editando && podeAbrirFormulario} aoFechar={() => setEditando(null)} titulo={editando === 'novo' ? 'Novo documento' : 'Editar documento'}>
        {editando && podeAbrirFormulario && <DocumentoForm documento={editando === 'novo' ? undefined : editando} aoSalvar={() => setEditando(null)} />}
      </Modal>
    </>
  )
}
