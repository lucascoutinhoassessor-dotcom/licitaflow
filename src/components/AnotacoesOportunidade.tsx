import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Bold, Code, Eraser, Highlighter, ImagePlus, Indent, Italic, Link2, List, ListChecks, ListOrdered, Minus, NotebookPen, Outdent,
  Pilcrow, Quote, Redo2, SquareCode, Strikethrough, Table, Underline, Undo2,
} from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useRecursos } from '@/hooks/useModulos'
import { Button, Card } from '@/components/ui'
import { formatarDataHora } from '@/lib/format'
import { limparHtml, linkSeguro, textoDasAnotacoes } from '@/lib/anotacoes'
import { cn } from '@/lib/utils'

interface Linha { conteudo: string; texto: string; updated_at: string; updated_by: string | null }
const semTabela = (e: unknown) => /oportunidade_anotacoes|42P01|PGRST205|schema cache/i.test(String((e as { message?: string; code?: string })?.message ?? '') + String((e as { code?: string })?.code ?? ''))

/** Reduz a imagem colada nas anotações (até 1000 px) para caber no banco. */
async function imagemReduzida(f: File) {
  const bmp = await createImageBitmap(f), k = Math.min(1, 1000 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.()
  const url = f.type === 'image/png' && c.width * c.height < 400_000 ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.8)
  if (url.length > 350_000) throw new Error('Imagem grande demais para as anotações. Use uma menor.')
  return url
}

/**
 * Anotações da equipe sobre a oportunidade (as mesmas na página do edital e no processo).
 * A IA usa este texto no Planejar com IA, no Acompanhar e no chat da Minha IA.
 */
export function AnotacoesOportunidade({ chave, className }: { chave: string | null; className?: string }) {
  const { org, podeEditar } = useOrg()
  const { estado } = useRecursos()
  const liberacao = estado('recurso-anotacoes')
  const qc = useQueryClient()
  const [editando, setEditando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const q = useQuery({
    queryKey: ['oportunidade-anotacoes', org?.id, chave], enabled: !!org && !!chave && liberacao === 'liberado', retry: (n, e) => !semTabela(e) && n < 2,
    queryFn: async () => {
      const { data, error } = await supabase.from('oportunidade_anotacoes').select('conteudo,texto,updated_at,updated_by').eq('org_id', org!.id).eq('chave', chave!).maybeSingle()
      if (error) throw error
      return data as Linha | null
    },
  })
  if (!chave || !org || liberacao === 'oculto') return null
  if (liberacao === 'em_breve') return (
    <Card className={cn('mb-5 p-4 opacity-70', className)}>
      <h2 className="flex items-center gap-2 text-lg font-semibold"><NotebookPen className="h-5 w-5 text-primary" />Anotações <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">Em breve</span></h2>
      <p className="mt-2 text-sm text-muted-foreground">O caderno de anotações da equipe estará disponível em breve.</p>
    </Card>
  )
  const indisponivel = q.isError && semTabela(q.error)
  const html = q.data?.conteudo ? limparHtml(q.data.conteudo) : ''

  async function salvar(conteudo: string) {
    setSalvando(true)
    try {
      const limpo = limparHtml(conteudo), texto = textoDasAnotacoes(limpo)
      const { error } = await supabase.from('oportunidade_anotacoes').upsert({ org_id: org!.id, chave: chave!, conteudo: limpo, texto }, { onConflict: 'org_id,chave' })
      if (error) throw error
      await qc.invalidateQueries({ queryKey: ['oportunidade-anotacoes', org!.id, chave] })
      setEditando(false)
      toast.success('Anotações salvas. A IA passa a considerá-las nas análises desta oportunidade.')
    } catch (e) {
      toast.error(semTabela(e) ? 'As anotações precisam de uma atualização do banco. O administrador já foi avisado; tente de novo em alguns minutos.' : mensagemErro(e))
    } finally { setSalvando(false) }
  }

  return (
    <Card className={cn('mb-5 p-4', className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><NotebookPen className="h-5 w-5 text-primary" />Anotações</h2>
        {!editando && podeEditar && !indisponivel && <Button tamanho="sm" variante="contorno" onClick={() => setEditando(true)}>{html ? 'Editar' : 'Escrever'}</Button>}
      </div>
      {indisponivel ? <p className="text-sm text-muted-foreground">As anotações precisam de uma atualização do banco de dados. O administrador da plataforma já foi avisado automaticamente; quando for aplicada, elas aparecem aqui sozinhas. <button className="underline" onClick={() => void q.refetch()}>Tentar de novo</button></p>
        : q.isLoading ? <p className="text-sm text-muted-foreground">Carregando anotações…</p>
        : q.isError ? <p className="text-sm text-destructive">Não foi possível carregar as anotações. <button className="underline" onClick={() => void q.refetch()}>Tentar novamente</button></p>
        : editando ? <EditorAnotacoes inicial={html} salvando={salvando} aoCancelar={() => setEditando(false)} aoSalvar={(c) => void salvar(c)} />
        : html ? <>
          <div className="anotacoes-conteudo" dangerouslySetInnerHTML={{ __html: html }} />
          <p className="mt-3 text-xs text-muted-foreground">Atualizado em {formatarDataHora(q.data!.updated_at)} · a IA considera estas anotações ao analisar esta oportunidade.</p>
        </>
        : <button type="button" disabled={!podeEditar} onClick={() => setEditando(true)} className="w-full rounded-lg border border-dashed p-4 text-left text-sm text-muted-foreground hover:bg-muted/40 disabled:cursor-default">
          {podeEditar ? 'Escreva suas anotações… (estratégia, documentos a separar, dúvidas, contatos). A IA usa este campo nas análises da oportunidade.' : 'Nenhuma anotação ainda.'}
        </button>}
    </Card>
  )
}

function B({ rotulo, on, ligado, children }: { rotulo: string; on: () => void; ligado?: boolean; children: React.ReactNode }) {
  return <button type="button" aria-label={rotulo} title={rotulo} aria-pressed={ligado} onMouseDown={(e) => e.preventDefault()} onClick={on}
    className={cn('inline-flex h-9 min-w-9 items-center justify-center rounded-lg px-1.5 text-sm font-semibold text-foreground/80 hover:bg-muted', ligado && 'bg-primary/15 text-primary ring-1 ring-primary/40')}>{children}</button>
}

function EditorAnotacoes({ inicial, salvando, aoCancelar, aoSalvar }: { inicial: string; salvando: boolean; aoCancelar: () => void; aoSalvar: (html: string) => void }) {
  const area = useRef<HTMLDivElement>(null), arquivo = useRef<HTMLInputElement>(null)
  const [, setTique] = useState(0)
  useEffect(() => {
    if (area.current) { area.current.innerHTML = inicial; area.current.focus() }
    try { document.execCommand('defaultParagraphSeparator', false, 'p') } catch { /* navegador sem suporte */ }
  }, [inicial])
  // Atualiza os botões ativos (negrito, listas...) conforme o cursor anda.
  useEffect(() => { const f = () => setTique((n) => n + 1); document.addEventListener('selectionchange', f); return () => document.removeEventListener('selectionchange', f) }, [])

  const cmd = (nome: string, valor?: string) => { area.current?.focus(); document.execCommand(nome, false, valor) }
  const ativo = (nome: string) => { try { return document.queryCommandState(nome) } catch { return false } }
  const bloco = () => { try { return String(document.queryCommandValue('formatBlock')).toLowerCase() } catch { return '' } }
  const dentroDoEditor = () => { const s = window.getSelection(); return !!s?.rangeCount && !!area.current?.contains(s.getRangeAt(0).commonAncestorContainer) ? s : null }
  /** Envolve a seleção num elemento (destaque e código em linha). */
  function envolver(tag: 'mark' | 'code') {
    const s = dentroDoEditor(); if (!s || s.isCollapsed) return
    const r = s.getRangeAt(0), el = document.createElement(tag)
    el.appendChild(r.extractContents()); r.insertNode(el)
    s.removeAllRanges(); const n = document.createRange(); n.selectNodeContents(el); s.addRange(n)
  }
  function tarefas() {
    cmd('insertUnorderedList')
    const s = dentroDoEditor(); let no: Node | null = s?.anchorNode ?? null
    while (no && no !== area.current && (no as Element).tagName !== 'UL') no = no.parentNode
    if (no && no !== area.current) { const ul = no as HTMLElement; if (ul.getAttribute('data-tarefas')) ul.removeAttribute('data-tarefas'); else ul.setAttribute('data-tarefas', 'sim') }
  }
  function link() {
    const s = dentroDoEditor(); if (!s || s.isCollapsed) { toast.info('Selecione o texto que vai virar link.'); return }
    const url = linkSeguro(window.prompt('Endereço do link (https://...)', 'https://') ?? '')
    if (!url) { toast.error('Use um endereço que comece com https://'); return }
    cmd('createLink', url)
  }
  function tabela() {
    const cel = '<td><br></td>'.repeat(3)
    cmd('insertHTML', `<table><tbody><tr><th>Coluna</th><th>Coluna</th><th>Coluna</th></tr><tr>${cel}</tr><tr>${cel}</tr></tbody></table><p><br></p>`)
  }
  async function imagem(f: File) { try { cmd('insertImage', await imagemReduzida(f)) } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível inserir a imagem.') } }
  // Clique na caixinha de uma tarefa marca/desmarca.
  function clicar(e: React.MouseEvent) {
    const li = (e.target as HTMLElement).closest('li')
    if (!li || li.parentElement?.getAttribute('data-tarefas') !== 'sim') return
    if (e.clientX - li.getBoundingClientRect().left > 24) return
    e.preventDefault()
    if (li.getAttribute('data-feito')) li.removeAttribute('data-feito'); else li.setAttribute('data-feito', 'sim')
  }

  const b = bloco()
  return (
    <div className="overflow-hidden rounded-xl border-2 border-primary/30 focus-within:border-primary/60">
      <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 p-1.5" role="toolbar" aria-label="Formatação das anotações">
        <B rotulo="Parágrafo" ligado={b === 'p' || b === 'div'} on={() => cmd('formatBlock', 'p')}><Pilcrow className="h-4 w-4" /></B>
        <B rotulo="Título 1" ligado={b === 'h1'} on={() => cmd('formatBlock', 'h1')}>H<sub>1</sub></B>
        <B rotulo="Título 2" ligado={b === 'h2'} on={() => cmd('formatBlock', 'h2')}>H<sub>2</sub></B>
        <B rotulo="Título 3" ligado={b === 'h3'} on={() => cmd('formatBlock', 'h3')}>H<sub>3</sub></B>
        <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
        <B rotulo="Negrito" ligado={ativo('bold')} on={() => cmd('bold')}><Bold className="h-4 w-4" /></B>
        <B rotulo="Itálico" ligado={ativo('italic')} on={() => cmd('italic')}><Italic className="h-4 w-4" /></B>
        <B rotulo="Sublinhado" ligado={ativo('underline')} on={() => cmd('underline')}><Underline className="h-4 w-4" /></B>
        <B rotulo="Tachado" ligado={ativo('strikeThrough')} on={() => cmd('strikeThrough')}><Strikethrough className="h-4 w-4" /></B>
        <B rotulo="Código" on={() => envolver('code')}><Code className="h-4 w-4" /></B>
        <B rotulo="Link" on={link}><Link2 className="h-4 w-4" /></B>
        <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
        <B rotulo="Lista" ligado={ativo('insertUnorderedList')} on={() => cmd('insertUnorderedList')}><List className="h-4 w-4" /></B>
        <B rotulo="Lista numerada" ligado={ativo('insertOrderedList')} on={() => cmd('insertOrderedList')}><ListOrdered className="h-4 w-4" /></B>
        <B rotulo="Lista de tarefas" on={tarefas}><ListChecks className="h-4 w-4" /></B>
        <B rotulo="Destacar" on={() => envolver('mark')}><Highlighter className="h-4 w-4" /></B>
        <B rotulo="Citação" ligado={b === 'blockquote'} on={() => cmd('formatBlock', b === 'blockquote' ? 'p' : 'blockquote')}><Quote className="h-4 w-4" /></B>
        <B rotulo="Bloco de código" ligado={b === 'pre'} on={() => cmd('formatBlock', b === 'pre' ? 'p' : 'pre')}><SquareCode className="h-4 w-4" /></B>
        <B rotulo="Linha divisória" on={() => cmd('insertHorizontalRule')}><Minus className="h-4 w-4" /></B>
        <B rotulo="Aumentar recuo" on={() => cmd('indent')}><Indent className="h-4 w-4" /></B>
        <B rotulo="Diminuir recuo" on={() => cmd('outdent')}><Outdent className="h-4 w-4" /></B>
        <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
        <B rotulo="Imagem" on={() => arquivo.current?.click()}><ImagePlus className="h-4 w-4" /></B>
        <B rotulo="Tabela" on={tabela}><Table className="h-4 w-4" /></B>
        <span className="ml-auto" />
        <B rotulo="Desfazer" on={() => cmd('undo')}><Undo2 className="h-4 w-4" /></B>
        <B rotulo="Refazer" on={() => cmd('redo')}><Redo2 className="h-4 w-4" /></B>
        <B rotulo="Limpar formatação" on={() => { cmd('removeFormat'); cmd('formatBlock', 'p') }}><Eraser className="h-4 w-4" /></B>
        <input ref={arquivo} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void imagem(f) }} />
      </div>
      <div ref={area} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Anotações da oportunidade"
        data-vazio="Escreva suas anotações…" onClick={clicar}
        onPaste={(e) => {
          // Colar de outros sites: entra só o texto com a formatação permitida.
          const htmlColado = e.clipboardData.getData('text/html')
          if (htmlColado) { e.preventDefault(); cmd('insertHTML', limparHtml(htmlColado)) }
        }}
        className="anotacoes-conteudo min-h-[220px] bg-background p-4 empty:before:text-muted-foreground empty:before:content-[attr(data-vazio)]" />
      <div className="flex items-center justify-end gap-2 border-t bg-muted/20 p-2">
        <Button variante="contorno" onClick={aoCancelar} disabled={salvando}>Cancelar</Button>
        <Button carregando={salvando} onClick={() => aoSalvar(area.current?.innerHTML ?? '')}>Salvar</Button>
      </div>
    </div>
  )
}
