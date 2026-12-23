import { useEffect, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Archive, ArchiveRestore, ArrowLeft, BellRing, Building2, CalendarClock, ExternalLink, FolderOpen, MoreHorizontal, Plus, Radar as IconeRadar, RefreshCw, RotateCcw, Settings2, Share2, Sparkles, Trash2, Users, X } from 'lucide-react'
import { supabase, mensagemErro, semDados } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useLista } from '@/hooks/useDados'
import { useRecursos } from '@/hooks/useModulos'
import { ETAPAS, ETAPAS_ATIVAS } from '@/lib/dominio'
import type { ProcessoColuna } from '@/types/db'
import { formatarDataHora, formatarMoeda } from '@/lib/format'
import { textoLimite } from '@/lib/agentesIA'
import { haQuanto } from '@/lib/agentesProcesso'
import { dadosProcesso, type CompraPNCP } from '@/lib/pncp'
import { preencherProcesso, resumoPreenchimento } from '@/lib/importarOportunidade'
import { MODALIDADES } from '@/lib/filtrosOportunidades'
import { UFS } from '@/lib/pecasJuridicas'
import { VISOES_RADAR, aderencia, faltam, identificacaoRadar, lerPalavras, lerValor, textoResultado, type EmpresaRadar, type ModoRadar, type PerfilRadar, type ResultadoAcaoRadar, type ResumoRadar, type SugestaoRadar, type VisaoRadar } from '@/lib/radar'
import { cn } from '@/lib/utils'
import { alvoPeloNome } from '@/lib/termometro'
import { notaDe, useCapag, useTermometroLiberado } from '@/hooks/useTermometro'
import { SeloTermometro } from '@/components/Termometro'
import { Aviso, Badge, Button, Campo, Card, Carregando, Input, Modal, Select, Textarea, Vazio } from '@/components/ui'
import { EtiquetaDaTela } from '@/components/EtiquetaDaTela'
import Paginacao, { POR_PAGINA } from '@/components/Paginacao'
import IdentificacaoRadar from '@/components/IdentificacaoRadar'
import { fetchPncp } from '@/lib/pncpFetch'

const nomeModalidade = (id: number | null) => MODALIDADES.find(([m]) => Number(m) === id)?.[1] ?? 'Outra modalidade'

/** Compra completa do PNCP para criar o processo; se a fonte falhar, usa a cópia guardada pelo Radar. */
async function compraCompleta(s: SugestaoRadar): Promise<CompraPNCP | null> {
  const m = /^(\d{14})-1-0*(\d+)\/(\d{4})$/.exec(s.controle)
  if (m) {
    try {
      const r = await fetchPncp(`https://pncp.gov.br/api/consulta/v1/orgaos/${m[1]}/compras/${m[3]}/${m[2]}`)
      if (r.ok) { const c = await r.json(); if (c?.numeroControlePNCP) return c as CompraPNCP }
    } catch { /* usa a cópia */ }
  }
  return s.compra?.orgaoEntidade ? s.compra : null
}

function EditarPerfil({ empresa, perfil, aoFechar }: { empresa: EmpresaRadar; perfil?: PerfilRadar; aoFechar: () => void }) {
  const { org } = useOrg()
  const qc = useQueryClient()
  const [palavras, setPalavras] = useState(empresa.palavras_chave.join(', '))
  const [excluir, setExcluir] = useState((perfil?.excluir ?? []).join(', '))
  const [ufs, setUfs] = useState<string[]>(perfil?.ufs ?? [])
  const [mods, setMods] = useState<number[]>(perfil?.modalidades ?? [])
  const [min, setMin] = useState(perfil?.valor_min != null ? String(perfil.valor_min).replace('.', ',') : '')
  const [max, setMax] = useState(perfil?.valor_max != null ? String(perfil.valor_max).replace('.', ',') : '')
  const [horas, setHoras] = useState(String(perfil?.antecedencia_horas ?? 24))
  const [ativo, setAtivo] = useState(perfil?.ativo ?? true)
  const [modo, setModo] = useState<ModoRadar>(perfil?.modo ?? 'manual')
  const [compat, setCompat] = useState(String(perfil?.compat_min ?? 60))
  const [limiteDia, setLimiteDia] = useState(String(perfil?.limite_dia ?? 5))
  const [destino, setDestino] = useState(perfil?.coluna_inicial ? `c:${perfil.coluna_inicial}` : perfil?.etapa_inicial ?? 'captacao')
  const [autorizo, setAutorizo] = useState(perfil?.modo === 'automatico')
  const automaticoLiberado = useRecursos().estado('recurso-radar-automatico') === 'liberado'
  const colunas = useLista<ProcessoColuna>('processo_colunas', { porEmpresa: false, ordem: ['ordem', true] })
  const [salvando, setSalvando] = useState(false)
  const alternar = <T,>(lista: T[], v: T) => (lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v])

  async function salvar() {
    const kw = lerPalavras(palavras)
    const vmin = lerValor(min), vmax = lerValor(max)
    if (vmin === undefined || vmax === undefined) return toast.error('Valor inválido. Use números, ex.: 50.000,00')
    if (vmin != null && vmax != null && vmin > vmax) return toast.error('O valor mínimo é maior que o máximo.')
    if (modo === 'automatico' && !autorizo) return toast.error('Para o modo automático, marque a autorização.')
    setSalvando(true)
    try {
      const e1 = await supabase.from('empresas').update({ palavras_chave: kw }).eq('id', empresa.empresa_id)
      if (e1.error) throw e1.error
      const e2 = await supabase.from('radar_perfis').upsert({
        empresa_id: empresa.empresa_id, org_id: org!.id, ativo, excluir: lerPalavras(excluir), ufs, modalidades: mods,
        valor_min: vmin, valor_max: vmax, antecedencia_horas: Math.min(720, Math.max(0, Number(horas) || 0)), updated_at: new Date().toISOString(),
        modo: modo === 'automatico' && !automaticoLiberado ? 'semiautomatico' : modo, compat_min: Math.min(100, Math.max(0, Number(compat) || 0)), limite_dia: Math.min(20, Math.max(1, Number(limiteDia) || 1)),
        etapa_inicial: destino.startsWith('c:') ? 'captacao' : destino, coluna_inicial: destino.startsWith('c:') ? destino.slice(2) : null,
      })
      if (e2.error) throw e2.error
      await Promise.all([qc.invalidateQueries({ queryKey: ['radar-resumo'] }), qc.invalidateQueries({ queryKey: ['radar-perfis'] }), qc.invalidateQueries({ queryKey: ['empresas'] })])
      toast.success('Perfil do Radar salvo. A próxima busca já usa os novos filtros.')
      aoFechar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" className="accent-primary" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />Radar ligado nesta empresa</label>
      <Campo rotulo="O que a empresa vende (palavras-chave)" htmlFor="rd-kw" ajuda="Separe por vírgula. Ex.: papel A4, toner, material de escritório. O Radar acha variações (papel → papéis).">
        <Textarea id="rd-kw" rows={3} value={palavras} onChange={(e) => setPalavras(e.target.value)} />
      </Campo>
      <Campo rotulo="Ignorar editais que citem" htmlFor="rd-ex" ajuda="Ex.: obra, locação, serviço de engenharia.">
        <Input id="rd-ex" value={excluir} onChange={(e) => setExcluir(e.target.value)} />
      </Campo>
      <div>
        <p className="mb-1.5 text-sm font-medium">Estados de interesse <span className="font-normal text-muted-foreground">(nenhum marcado = todo o Brasil)</span></p>
        <button type="button" className="mb-2 min-h-11 text-sm font-medium text-primary" onClick={() => setUfs([])}>Buscar nacionalmente</button>
        <div className="flex flex-wrap gap-1.5">{UFS.map((u) => (
          <button key={u} type="button" aria-pressed={ufs.includes(u)} onClick={() => setUfs(alternar(ufs, u))} className={cn('min-h-11 min-w-11 rounded-xl border px-2 py-1 text-sm font-medium', ufs.includes(u) ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{u}</button>
        ))}</div>
      </div>
      <div>
        <p className="mb-1.5 text-sm font-medium">Modalidades <span className="font-normal text-muted-foreground">(nenhuma marcada = todas)</span></p>
        <div className="flex flex-wrap gap-1.5">{MODALIDADES.map(([id, nome]) => (
          <button key={id} type="button" aria-pressed={mods.includes(Number(id))} onClick={() => setMods(alternar(mods, Number(id)))} className={cn('min-h-11 min-w-11 rounded-xl border px-2 py-1 text-sm font-medium', mods.includes(Number(id)) ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{nome}</button>
        ))}</div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Campo rotulo="Valor mínimo (R$)" htmlFor="rd-min"><Input id="rd-min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="sem mínimo" /></Campo>
        <Campo rotulo="Valor máximo (R$)" htmlFor="rd-max"><Input id="rd-max" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} placeholder="sem máximo" /></Campo>
        <Campo rotulo="Antecedência mínima (horas)" htmlFor="rd-h" ajuda="Ignora editais que encerram antes disso."><Input id="rd-h" type="number" min={0} max={720} value={horas} onChange={(e) => setHoras(e.target.value)} /></Campo>
      </div>
      <fieldset className="min-w-0 space-y-3 rounded-xl border p-3">
        <legend className="px-1 text-sm font-semibold">Adição ao funil de processos</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {([['manual', 'Manual', 'O Radar recomenda e você decide.'], ['semiautomatico', 'Semiautomático', 'O Radar separa as compatíveis em "Recomendadas" e você confirma.'], ['automatico', 'Automático', 'O Radar leva ao funil as compatíveis, até o limite do dia.']] as [ModoRadar, string, string][]).map(([id, r, d]) => (
            <label key={id} className={cn('flex cursor-pointer flex-col gap-1 rounded-xl border p-3 text-sm has-[:focus-visible]:ring-2', modo === id && 'border-primary bg-primary/5', id === 'automatico' && !automaticoLiberado && 'cursor-not-allowed opacity-60')}>
              <span className="flex items-center gap-2 font-medium"><input type="radio" className="size-5 shrink-0 accent-emerald-600" name="rd-modo" checked={modo === id} disabled={id === 'automatico' && !automaticoLiberado} onChange={() => setModo(id)} />{r}</span>
              <span className="text-xs text-muted-foreground">{d}{id === 'automatico' && !automaticoLiberado ? ' Não liberado para a sua conta.' : ''}</span>
            </label>
          ))}
        </div>
        {modo !== 'manual' && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Campo rotulo="Compatibilidade mínima (0–100)" htmlFor="rd-compat" ajuda="Pontuação do Radar a partir da qual a oportunidade é recomendada."><Input id="rd-compat" type="number" min={0} max={100} value={compat} onChange={(e) => setCompat(e.target.value)} /></Campo>
            {modo === 'automatico' && <Campo rotulo="Limite por dia" htmlFor="rd-lim" ajuda="Máximo de oportunidades levadas ao funil por dia (até 20)."><Input id="rd-lim" type="number" min={1} max={20} value={limiteDia} onChange={(e) => setLimiteDia(e.target.value)} /></Campo>}
            <Campo rotulo="Etapa inicial no funil" htmlFor="rd-etapa">
              <Select id="rd-etapa" value={destino} onChange={(e) => setDestino(e.target.value)}>
                <optgroup label="Etapas">{ETAPAS_ATIVAS.map((e) => <option key={e} value={e}>{ETAPAS[e]}</option>)}</optgroup>
                {(colunas.data ?? []).length > 0 && <optgroup label="Suas colunas">{colunas.data!.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nome}</option>)}</optgroup>}
              </Select>
            </Campo>
          </div>
        )}
        {modo === 'automatico' && (
          <label className="flex items-start gap-3 rounded-xl border bg-muted/30 p-3 text-sm has-[:checked]:border-emerald-500/60"><input type="checkbox" role="switch" checked={autorizo} onChange={(e) => setAutorizo(e.target.checked)} />
            <span className="min-w-0"><strong className="block">Autorizo o Radar a criar processos</strong><span className="mt-1 block text-sm text-muted-foreground">Só entram oportunidades que atingirem a compatibilidade mínima, até o limite diário. Processos arquivados, excluídos ou já no funil ficam de fora.</span></span></label>
        )}
        <p className="text-xs text-muted-foreground">Palavras-chave negativas, região, valores e modalidades acima também valem para a adição ao funil.</p>
      </fieldset>
      <Button carregando={salvando} onClick={salvar}>Salvar perfil</Button>
    </div>
  )
}

export default function Radar() {
  const { org, podeEditar, podeAdministrar, organizacoes, trocarOrg } = useOrg()
  const [params, setParams] = useSearchParams()
  const orgEmail = params.get('org')
  const empresaEmail = params.get('empresa') || ''
  const sugestaoEmail = /^\d+$/.test(params.get('sugestao') || '') ? params.get('sugestao') : null
  useEffect(() => {
    if (orgEmail && orgEmail !== org?.id && organizacoes.some((o) => o.id === orgEmail)) trocarOrg(orgEmail)
  }, [orgEmail, org?.id, organizacoes, trocarOrg])
  const abrindoOrgEmail = !!orgEmail && orgEmail !== org?.id && organizacoes.some((o) => o.id === orgEmail)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [aba, setAba] = useState<VisaoRadar>('nova')
  const [selecao, setSelecao] = useState<Set<number>>(new Set())
  const [todosFiltrados, setTodosFiltrados] = useState(false)
  const [confirmar, setConfirmar] = useState<{ acao: 'excluir' | 'arquivar' | 'adicionar'; ids: number[] | null; total: number } | null>(null)
  const [emMassa, setEmMassa] = useState(false)
  const fornecedoresLiberado = useRecursos().estado('recurso-fornecedores-ia') === 'liberado'
  const [filtroEmpresa, setFiltroEmpresa] = useState(empresaEmail)
  useEffect(() => { setFiltroEmpresa(empresaEmail) }, [empresaEmail])
  function verTodas() {
    setParams((anteriores) => { const p = new URLSearchParams(anteriores); p.delete('sugestao'); return p }, { replace: true })
  }
  const [editando, setEditando] = useState<EmpresaRadar | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)

  const resumo = useQuery({ queryKey: ['radar-resumo', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.rpc('radar_resumo', { p_org: org!.id }); if (error) throw error; if (!data) throw semDados(); return data as ResumoRadar
  } })
  const perfis = useQuery({ queryKey: ['radar-perfis', org?.id], enabled: !!org, queryFn: async () => {
    const { data, error } = await supabase.from('radar_perfis').select('*').eq('org_id', org!.id); if (error) throw error; return data as PerfilRadar[]
  } })
  const [pagina, setPagina] = useState(1)
  useEffect(() => { setPagina(1) }, [aba, filtroEmpresa, sugestaoEmail, org?.id])
  // Só a página da tela vem do banco (20 por vez). Empresa e prazo filtram no banco, para a contagem bater.
  const contagens = useQuery({ queryKey: ['radar-contagens', org?.id, filtroEmpresa], enabled: !!org && !abrindoOrgEmail, queryFn: async () => {
    const { data, error } = await supabase.rpc('radar_contagens', { p_org: org!.id, p_empresa: filtroEmpresa || null }); if (error) throw error; return data as Record<VisaoRadar, number>
  } })
  // Só a página da tela vem do banco (20 por vez), pela mesma regra das contagens e de "selecionar todos os filtrados".
  const sugestoes = useQuery({ queryKey: ['radar-sugestoes', org?.id, aba, filtroEmpresa, pagina, sugestaoEmail], enabled: !!org && !abrindoOrgEmail, placeholderData: (anterior) => anterior, queryFn: async () => {
    const { data, error } = await supabase.rpc('radar_pagina', { p_org: org!.id, p_visao: aba, p_empresa: filtroEmpresa || null, p_offset: (pagina - 1) * POR_PAGINA, p_limite: POR_PAGINA, p_id: sugestaoEmail ? Number(sugestaoEmail) : null })
    if (error) throw error
    const r = data as { total: number; lista: SugestaoRadar[] }
    return { lista: r.lista, total: r.total }
  } })
  useEffect(() => { setSelecao(new Set()); setTodosFiltrados(false) }, [aba, filtroEmpresa, pagina, org?.id])
  useEffect(() => { if (resumo.data && !abrindoOrgEmail && filtroEmpresa && !resumo.data.empresas.some((e) => e.empresa_id === filtroEmpresa)) setFiltroEmpresa('') }, [resumo.data, filtroEmpresa, abrindoOrgEmail])
  const lista = sugestoes.data?.lista ?? []
  const totalPaginas = Math.max(1, Math.ceil((sugestoes.data?.total ?? 0) / POR_PAGINA))
  // Decidir a última sugestão de uma página leva para a anterior.
  useEffect(() => { if (pagina > totalPaginas) setPagina(totalPaginas) }, [pagina, totalPaginas])
  const nomeEmpresa = (id: string) => { const e = resumo.data?.empresas.find((x) => x.empresa_id === id); return e ? (e.nome_fantasia || e.razao_social) : '' }
  // Termômetro de Pagamento de cada sugestão (pelo nome do órgão e pela cidade; o resumo guardado não traz a esfera).
  const termometroLiberado = useTermometroLiberado()
  const alvoDe = (s: SugestaoRadar) => alvoPeloNome(s.orgao, s.uf, s.compra?.unidadeOrgao?.municipioNome)
  const capag = useCapag(lista.map(alvoDe), termometroLiberado)
  const atualizar = () => Promise.all([qc.invalidateQueries({ queryKey: ['radar-sugestoes'] }), qc.invalidateQueries({ queryKey: ['radar-resumo'] }), qc.invalidateQueries({ queryKey: ['radar-contagens'] }), qc.invalidateQueries({ queryKey: ['processos'] })])

  async function buscarAgora(e: EmpresaRadar) {
    setOcupado(`b-${e.empresa_id}`)
    try {
      const { data, error } = await supabase.rpc('radar_buscar_agora', { p_empresa: e.empresa_id })
      if (error) throw error
      const n = (data as { novas: number }).novas
      toast.success(n ? `${n} ${n === 1 ? 'oportunidade nova encontrada' : 'oportunidades novas encontradas'}.` : 'Nenhuma oportunidade nova agora. O Radar procura de novo amanhã às 7h.')
      await atualizar()
    } catch (err) { toast.error(mensagemErro(err)) } finally { setOcupado(null) }
  }

  async function adicionar(s: SugestaoRadar) {
    if (ocupado) return
    setOcupado(`a-${s.id}`)
    try {
      // PNCP atualizado quando responde; senão o banco usa a cópia guardada pelo Radar.
      const compra = await compraCompleta(s).catch(() => null)
      const dados = compra ? dadosProcesso(compra, s.empresa_id) : null
      const { data, error } = await supabase.rpc('radar_adicionar', { p_id: s.id, p_dados: dados })
      if (error) throw error
      const r = data as { processo_id: string; ja_existia: boolean }
      const abrir = { label: 'Abrir processo', onClick: () => navigate(`/app/processos/${r.processo_id}`) }
      if (r.ja_existia) toast.info('Esta oportunidade já está no funil.', { action: abrir })
      else {
        toast.success('Oportunidade adicionada ao funil com sucesso.', { action: abrir })
        // Itens, prazos e tarefas do edital; se falhar, o processo fica criado e dá para puxar depois na tela dele.
        if (compra && dados) void preencherProcesso({ id: r.processo_id, org_id: org!.id, empresa_id: s.empresa_id, modalidade: dados.modalidade, data_abertura: dados.data_abertura ?? null }, compra)
          .then((x) => toast.success(resumoPreenchimento(x)), () => toast.info('Para itens e prazos, use "Puxar dados do edital" no processo.'))
      }
      await atualizar()
    } catch (err) { toast.error(mensagemErro(err)) } finally { setOcupado(null) }
  }

  async function agir(ids: number[], acao: 'arquivar' | 'excluir' | 'restaurar', verbo: string) {
    const { data, error } = await supabase.rpc('radar_acao', { p_ids: ids, p_acao: acao })
    if (error) throw error
    const t = textoResultado(data as ResultadoAcaoRadar, verbo)
    if (t.falhas) toast.warning(`${t.ok} ${t.falhas}`)
    else toast.success(t.ok, acao === 'arquivar' || acao === 'excluir' ? { action: { label: 'Desfazer', onClick: () => void supabase.rpc('radar_acao', { p_ids: ids, p_acao: 'restaurar' }).then(atualizar) } } : undefined)
    await atualizar()
  }
  async function agirUm(s: SugestaoRadar, acao: 'arquivar' | 'excluir' | 'restaurar') {
    setOcupado(`d-${s.id}`)
    try { await agir([s.id], acao, acao === 'arquivar' ? 'arquivada' : acao === 'excluir' ? 'enviada para a lixeira' : 'restaurada') } catch (err) { toast.error(mensagemErro(err)) } finally { setOcupado(null) }
  }
  async function compartilhar(s: SugestaoRadar) {
    const rota = identificacaoRadar(s).rota
    const url = rota ? `${window.location.origin}${rota}` : `https://pncp.gov.br/app/editais?q=${encodeURIComponent(s.controle)}`
    const texto = `${s.objeto ?? 'Oportunidade'} — ${s.orgao ?? ''}${s.encerramento ? ` · propostas até ${formatarDataHora(s.encerramento)}` : ''}`
    try { if (navigator.share) await navigator.share({ title: 'Oportunidade', text: texto, url }); else { await navigator.clipboard.writeText(`${texto}\n${url}`); toast.success('Link copiado.') } } catch { /* cancelado */ }
  }

  // Seleção: ids da página ou todos os resultados filtrados (resolvidos no banco na hora da ação).
  const idsDaPagina = lista.map((x) => x.id)
  const todaPagina = idsDaPagina.length > 0 && idsDaPagina.every((id) => selecao.has(id))
  const qtdSelecionada = todosFiltrados ? (sugestoes.data?.total ?? 0) : selecao.size
  const alternarItem = (id: number) => { setTodosFiltrados(false); setSelecao((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }) }
  async function idsDaSelecao(): Promise<number[]> {
    if (!todosFiltrados) return [...selecao]
    const { data, error } = await supabase.rpc('radar_ids_da_visao', { p_org: org!.id, p_visao: aba, p_empresa: filtroEmpresa || null })
    if (error) throw error
    return (data as number[]) ?? []
  }
  async function executarMassa(acao: 'arquivar' | 'excluir' | 'restaurar' | 'adicionar') {
    setEmMassa(true)
    try {
      const ids = await idsDaSelecao()
      if (!ids.length) { toast.info('Nenhuma oportunidade selecionada.'); return }
      if (acao === 'adicionar') {
        let ok = 0, ja = 0; const falhas: string[] = []
        for (let i = 0; i < ids.length; i += 100) {
          const { data, error } = await supabase.rpc('radar_adicionar_lote', { p_ids: ids.slice(i, i + 100) })
          if (error) throw error
          const r = data as { adicionadas: unknown[]; ja_existiam: unknown[]; falhas: { motivo: string }[] }
          ok += r.adicionadas.length; ja += r.ja_existiam.length; falhas.push(...r.falhas.map((f) => f.motivo))
        }
        const msg = `${ok} oportunidade(s) adicionada(s) ao funil${ja ? `; ${ja} já estavam no funil` : ''}.`
        if (falhas.length) toast.warning(`${msg} ${falhas.length} com falha: ${[...new Set(falhas)].join('; ')}.`)
        else toast.success(`${msg} Para itens e prazos de cada edital, use "Puxar dados do edital" no processo.`, { action: { label: 'Abrir funil', onClick: () => navigate('/app/processos') } })
        await atualizar()
      } else await agir(ids, acao, acao === 'arquivar' ? 'arquivada(s)' : acao === 'excluir' ? 'enviada(s) para a lixeira' : 'restaurada(s)')
      setSelecao(new Set()); setTodosFiltrados(false)
    } catch (err) { toast.error(mensagemErro(err)) } finally { setEmMassa(false); setConfirmar(null) }
  }

  const voltar = <Link to="/app/agentes" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Agentes de IA</Link>
  if (resumo.isLoading || abrindoOrgEmail) return <Carregando />
  if (resumo.isError) return <>{voltar}<Aviso>Não foi possível abrir o Radar agora. <button type="button" className="font-semibold underline" onClick={() => resumo.refetch()}>Tentar de novo</button></Aviso></>
  const r = resumo.data!
  const monitoradas = r.empresas.filter((e) => e.monitorada).length
  const pendentes = r.empresas.reduce((s, e) => s + e.pendentes, 0)

  return (
    <>
      {voltar}
      <Card className="mb-5 p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold"><IconeRadar className="h-6 w-6 text-primary" />Radar<EtiquetaDaTela /></h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Todo dia às 7h o Radar cruza os editais abertos com o perfil de cada empresa e sugere os que combinam, com o motivo.
              As oportunidades também chegam ao e-mail da sua conta. Você decide o que vai para o funil.
            </p>
          </div>
          <Badge cor="azul">Seu plano: {textoLimite(r.limite.limite, 'simultaneo')}</Badge>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Empresas monitoradas</p><p className="mt-1 text-2xl font-semibold">{monitoradas}<span className="text-sm font-normal text-muted-foreground"> / {r.empresas.length}</span></p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Oportunidades para avaliar</p><p className={cn('mt-1 text-2xl font-semibold', pendentes > 0 && 'text-primary')}>{pendentes}</p></div>
          <div className="col-span-2 rounded-lg border p-3 lg:col-span-1"><p className="text-xs text-muted-foreground">Próxima busca automática</p><p className="mt-1 text-lg font-semibold">Amanhã às 7h</p></div>
        </div>
        {r.limite.limite === 0 && <div className="mt-4"><Aviso tipo="info">O seu plano não inclui o Radar. <Link to="/app/plano" className="font-semibold underline">Ver planos</Link>.</Aviso></div>}
        <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground"><BellRing className="h-3.5 w-3.5" />Para saber das oportunidades no celular, toque em "Ativar notificações" na tela de <Link to="/app/avisos" className="font-medium text-primary hover:underline">Avisos</Link>.</p>
      </Card>

      <h2 className="mb-3 text-lg font-semibold">Perfil de cada empresa</h2>
      {!r.empresas.length ? (
        <Vazio icone={Building2} titulo="Nenhuma empresa cadastrada" texto={podeAdministrar ? "Cadastre a empresa e diga o que ela vende para o Radar começar." : "Peça ao responsável pela organização para cadastrar uma empresa e configurar o Radar."} acao={podeAdministrar ? <Link to="/app/empresas"><Button>Cadastrar empresa</Button></Link> : undefined} />
      ) : (
        <div className="mb-6 grid gap-3 lg:grid-cols-2">
          {r.empresas.map((e) => {
            const p = perfis.data?.find((x) => x.empresa_id === e.empresa_id)
            return (
              <Card key={e.empresa_id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{e.nome_fantasia || e.razao_social}</p>
                    <p className={cn('text-xs font-medium', e.monitorada ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')}>
                      {e.monitorada ? `Monitorada${e.ultima_busca ? ` · última busca ${haQuanto(e.ultima_busca)}` : ' · primeira busca amanhã às 7h'}` : e.motivo}
                    </p>
                  </div>
                  {e.pendentes > 0 && <Badge cor="azul">{e.pendentes} para avaliar</Badge>}
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  {e.palavras_chave.length ? e.palavras_chave.map((k) => <Badge key={k}>{k}</Badge>) : <span className="text-xs text-muted-foreground">Sem palavras-chave</span>}
                </div>
                {p && (p.ufs.length > 0 || p.modalidades.length > 0 || p.valor_min != null || p.valor_max != null || p.excluir.length > 0) && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {[p.ufs.length ? p.ufs.join(', ') : 'Todo o Brasil', p.modalidades.length ? p.modalidades.map(nomeModalidade).join(', ') : null,
                      p.valor_min != null ? `a partir de ${formatarMoeda(p.valor_min)}` : null, p.valor_max != null ? `até ${formatarMoeda(p.valor_max)}` : null,
                      p.excluir.length ? `ignora: ${p.excluir.join(', ')}` : null].filter(Boolean).join(' · ')}
                  </p>
                )}
                {podeEditar && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button tamanho="sm" variante="contorno" onClick={() => setEditando(e)}><Settings2 className="h-4 w-4" />Ajustar perfil</Button>
                    {e.monitorada && <Button tamanho="sm" variante="contorno" carregando={ocupado === `b-${e.empresa_id}`} onClick={() => buscarAgora(e)}><RefreshCw className="h-4 w-4" />Buscar agora</Button>}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Oportunidades encontradas</h2>
        <div className="flex flex-wrap items-center gap-2">
          {r.empresas.length > 1 && (
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={filtroEmpresa} onChange={(e) => { verTodas(); setFiltroEmpresa(e.target.value) }} aria-label="Filtrar por empresa">
              <option value="">Todas as empresas</option>
              {r.empresas.map((e) => <option key={e.empresa_id} value={e.empresa_id}>{e.nome_fantasia || e.razao_social}</option>)}
            </select>
          )}
        </div>
      </div>
      <div className="-mx-1 mb-3 overflow-x-auto px-1">
        <div className="flex min-w-max gap-1.5" role="tablist" aria-label="Visões do Radar">
          {VISOES_RADAR.map((v) => {
            const n = contagens.data?.[v.id]
            return (
              <button key={v.id} type="button" role="tab" aria-selected={aba === v.id} onClick={() => { verTodas(); setAba(v.id) }}
                className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors', aba === v.id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                {v.id === 'excluida' && <Trash2 className="h-3.5 w-3.5" />}{v.id === 'arquivada' && <Archive className="h-3.5 w-3.5" />}{v.rotulo}
                {n != null && <span className={cn('rounded-full px-1.5 text-xs', aba === v.id ? 'bg-white/20' : 'bg-muted text-muted-foreground')}>{n}</span>}
              </button>
            )
          })}
        </div>
      </div>
      {aba === 'excluida' && <p className="mb-3 text-xs text-muted-foreground">Oportunidades excluídas ficam aqui e não voltam a aparecer nas buscas do Radar. Restaure para vê-las de novo.</p>}
      {aba === 'arquivada' && <p className="mb-3 text-xs text-muted-foreground">Arquivadas e descartadas ficam guardadas e não voltam como novas nas buscas do Radar.</p>}
      {aba === 'recomendada' && <p className="mb-3 text-xs text-muted-foreground">Oportunidades novas com compatibilidade igual ou acima da mínima do perfil da empresa (padrão 60). Ajuste no perfil.</p>}
      {sugestaoEmail && <div className="mb-3 flex items-center justify-between gap-2 text-sm"><span>Oportunidade acessada pelo e-mail.</span><Button tamanho="sm" variante="contorno" onClick={verTodas}>Ver todas as oportunidades</Button></div>}

      {podeEditar && lista.length > 0 && (
        <div className={cn('sticky top-0 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 px-3 py-2 text-sm shadow-sm backdrop-blur', qtdSelecionada === 0 && 'shadow-none')}>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="selecao-radar" aria-label="Selecionar esta página" checked={todaPagina || todosFiltrados} onChange={(e) => { setTodosFiltrados(false); setSelecao(e.target.checked ? new Set(idsDaPagina) : new Set()) }} />
            {qtdSelecionada ? <strong>{qtdSelecionada} selecionada(s)</strong> : <span className="text-muted-foreground">Selecionar página</span>}
          </label>
          {todaPagina && !todosFiltrados && (sugestoes.data?.total ?? 0) > lista.length && (
            <button type="button" className="text-primary underline" onClick={() => setTodosFiltrados(true)}>Selecionar todas as {sugestoes.data!.total} desta visão</button>
          )}
          {qtdSelecionada > 0 && (
            <div className="ml-auto flex flex-wrap gap-1.5">
              {(aba === 'nova' || aba === 'recomendada' || aba === 'todas') && <Button tamanho="sm" disabled={emMassa} onClick={() => setConfirmar({ acao: 'adicionar', ids: null, total: qtdSelecionada })}><Plus className="h-4 w-4" />Adicionar ao funil</Button>}
              {aba !== 'arquivada' && aba !== 'excluida' && <Button tamanho="sm" variante="contorno" disabled={emMassa} onClick={() => setConfirmar({ acao: 'arquivar', ids: null, total: qtdSelecionada })}><Archive className="h-4 w-4" />Arquivar</Button>}
              {(aba === 'arquivada' || aba === 'excluida') && <Button tamanho="sm" variante="contorno" carregando={emMassa} onClick={() => executarMassa('restaurar')}><RotateCcw className="h-4 w-4" />Restaurar</Button>}
              {aba !== 'excluida' && <Button tamanho="sm" variante="perigo" disabled={emMassa} onClick={() => setConfirmar({ acao: 'excluir', ids: null, total: qtdSelecionada })}><Trash2 className="h-4 w-4" />Excluir</Button>}
              <Button tamanho="sm" variante="fantasma" onClick={() => { setSelecao(new Set()); setTodosFiltrados(false) }}><X className="h-4 w-4" />Limpar</Button>
            </div>
          )}
        </div>
      )}

      {sugestoes.isLoading ? <Carregando /> : !lista.length ? (
        <Card className="p-5 text-sm text-muted-foreground">
          {sugestaoEmail ? 'Esta oportunidade não está disponível nesta conta. Use “Ver todas as oportunidades” para acessar o Radar.' : aba === 'nova' || aba === 'todas' ? (monitoradas ? 'Nenhuma oportunidade para avaliar agora. O Radar procura todo dia às 7h; use "Buscar agora" no perfil da empresa para procurar já.' : 'Cadastre as palavras-chave de uma empresa para o Radar começar a procurar.')
            : aba === 'recomendada' ? 'Nenhuma oportunidade acima da compatibilidade mínima agora.'
            : aba === 'adicionada' ? 'Nenhuma oportunidade levada ao funil ainda.' : aba === 'arquivada' ? 'Nenhuma oportunidade arquivada.' : 'A lixeira está vazia.'}
        </Card>
      ) : (
        <div className="space-y-3">
          {lista.map((s) => {
            const a = aderencia(s.pontuacao)
            const identificacao = identificacaoRadar(s)
            const marcada = todosFiltrados || selecao.has(s.id)
            const guardada = s.status === 'arquivada' || s.status === 'excluida' || s.status === 'descartada'
            return (
              <Card key={s.id} className={cn('p-4', marcada && 'ring-2 ring-primary/60')}>
                <div className="flex items-start gap-3">
                  {podeEditar && <input type="checkbox" className="selecao-radar" aria-label="Selecionar oportunidade" checked={marcada} onChange={() => { if (todosFiltrados) { setTodosFiltrados(false); setSelecao(new Set(idsDaPagina.filter((x) => x !== s.id))) } else alternarItem(s.id) }} />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge cor={a.cor}><Sparkles className="mr-1 inline h-3 w-3" />{a.rotulo}</Badge>
                        {s.recomendada && s.status === 'nova' && <Badge cor="verde">Recomendada</Badge>}
                        {s.adicionada_auto && <Badge cor="azul">Adicionada pelo modo automático</Badge>}
                        {s.status === 'arquivada' && <Badge>Arquivada</Badge>}{s.status === 'descartada' && <Badge>Descartada</Badge>}{s.status === 'excluida' && <Badge cor="vermelho">Na lixeira</Badge>}
                        <span>{nomeModalidade(s.modalidade)}</span>
                        {s.uf && <span>· {s.uf}</span>}
                        {r.empresas.length > 1 && <span>· para {nomeEmpresa(s.empresa_id)}</span>}
                      </div>
                      <Menu.Root>
                        <Menu.Trigger asChild><Button tamanho="icone" variante="fantasma" aria-label="Mais ações"><MoreHorizontal className="h-4 w-4" /></Button></Menu.Trigger>
                        <Menu.Portal>
                          <Menu.Content align="end" sideOffset={4} className="z-50 min-w-[220px] rounded-lg border bg-popover p-1 text-sm shadow-lg">
                            {identificacao.rota && <Item icone={ExternalLink} onSelect={() => navigate(identificacao.rota!)}>Ver detalhes do edital</Item>}
                            {s.status !== 'adicionada' && !guardada && podeEditar && <Item icone={Plus} onSelect={() => adicionar(s)}>Adicionar ao funil</Item>}
                            {s.processo_id && <Item icone={FolderOpen} onSelect={() => navigate(`/app/processos/${s.processo_id}`)}>Abrir processo</Item>}
                            {fornecedoresLiberado && <Item icone={Users} onSelect={() => navigate(`/app/agentes/fornecedores?controle=${encodeURIComponent(s.controle)}`)}>Encontrar fornecedores</Item>}
                            <Item icone={Share2} onSelect={() => compartilhar(s)}>Compartilhar</Item>
                            {podeEditar && <Menu.Separator className="my-1 h-px bg-border" />}
                            {podeEditar && !guardada && <Item icone={Archive} onSelect={() => agirUm(s, 'arquivar')}>Arquivar</Item>}
                            {podeEditar && guardada && <Item icone={ArchiveRestore} onSelect={() => agirUm(s, 'restaurar')}>Restaurar</Item>}
                            {podeEditar && s.status !== 'excluida' && <Item icone={Trash2} perigo onSelect={() => setConfirmar({ acao: 'excluir', ids: [s.id], total: 1 })}>Excluir</Item>}
                          </Menu.Content>
                        </Menu.Portal>
                      </Menu.Root>
                    </div>
                    <p className="mt-1.5 font-medium leading-snug">{s.objeto}</p>
                    {s.orgao && <p className="mt-0.5 text-sm text-muted-foreground">{s.orgao}</p>}
                    <IdentificacaoRadar dados={identificacao} />
                    {termometroLiberado && capag.data && <SeloTermometro className="mt-1" alvo={alvoDe(s)} ente={notaDe(capag.data, alvoDe(s))} peloNome />}
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <span className="font-medium">{s.valor ? formatarMoeda(s.valor) : 'Valor não divulgado'}</span>
                      {s.encerramento && <span className="flex items-center gap-1"><CalendarClock className="h-4 w-4 text-muted-foreground" />{formatarDataHora(s.encerramento)} <span className="text-xs text-muted-foreground">({faltam(s.encerramento)})</span></span>}
                    </div>
                    {s.motivos.length > 0 && (
                      <div className="mt-2">
                        <p className="text-xs font-medium text-muted-foreground">Por que o Radar sugeriu:</p>
                        <ul className="mt-1 flex flex-wrap gap-1.5">{s.motivos.filter((m) => !m.startsWith('Prazo final')).map((m, i) => <li key={i} className="rounded-md bg-muted px-2 py-0.5 text-xs">{m}</li>)}</ul>
                      </div>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {s.status === 'nova' && podeEditar && <Button tamanho="sm" carregando={ocupado === `a-${s.id}`} onClick={() => adicionar(s)}><Plus className="h-4 w-4" />Adicionar ao funil</Button>}
                      {s.status === 'adicionada' && s.processo_id && <Link to={`/app/processos/${s.processo_id}`}><Button tamanho="sm">Abrir processo</Button></Link>}
                      {identificacao.rota && <Link to={identificacao.rota}><Button tamanho="sm" variante="contorno"><ExternalLink className="h-4 w-4" />Ver edital</Button></Link>}
                      {s.status === 'nova' && podeEditar && <Button tamanho="sm" variante="contorno" carregando={ocupado === `d-${s.id}`} onClick={() => agirUm(s, 'arquivar')}><Archive className="h-4 w-4" />Arquivar</Button>}
                      {guardada && podeEditar && <Button tamanho="sm" variante="contorno" carregando={ocupado === `d-${s.id}`} onClick={() => agirUm(s, 'restaurar')}><RotateCcw className="h-4 w-4" />Restaurar</Button>}
                    </div>
                  </div>
                </div>
              </Card>
            )
          })}
          <Paginacao pagina={pagina} totalPaginas={totalPaginas} aoMudar={setPagina} carregando={sugestoes.isFetching} />
        </div>
      )}

      <Modal aberto={!!confirmar} aoFechar={() => !emMassa && setConfirmar(null)} titulo={confirmar?.acao === 'excluir' ? 'Excluir oportunidades' : confirmar?.acao === 'arquivar' ? 'Arquivar oportunidades' : 'Adicionar ao funil'}>
        {confirmar && (
          <div className="space-y-4 text-sm">
            <p>
              {confirmar.acao === 'excluir' && <>Enviar <strong>{confirmar.total} oportunidade(s)</strong> para a lixeira do Radar? Elas não voltam a aparecer nas próximas buscas. Processos já criados no funil não são afetados. Dá para restaurar pela visão Lixeira.</>}
              {confirmar.acao === 'arquivar' && <>Arquivar <strong>{confirmar.total} oportunidade(s)</strong>? Ficam guardadas em Arquivadas e não voltam como novas. Processos já criados no funil não são afetados.</>}
              {confirmar.acao === 'adicionar' && <>Criar processos no funil para <strong>{confirmar.total} oportunidade(s)</strong>? As que já estão no funil não são duplicadas. Itens e prazos de cada edital podem ser puxados depois, na tela do processo.</>}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="contorno" disabled={emMassa} onClick={() => setConfirmar(null)}>Cancelar</Button>
              <Button variante={confirmar.acao === 'excluir' ? 'perigo' : 'primario'} carregando={emMassa} onClick={() => {
                if (confirmar.ids) { const alvo = lista.find((x) => x.id === confirmar.ids![0]); setConfirmar(null); if (alvo) void agirUm(alvo, 'excluir') } else void executarMassa(confirmar.acao)
              }}>{confirmar.acao === 'excluir' ? `Excluir ${confirmar.total}` : confirmar.acao === 'arquivar' ? `Arquivar ${confirmar.total}` : `Adicionar ${confirmar.total}`}</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal aberto={!!editando} aoFechar={() => setEditando(null)} titulo={`Perfil do Radar · ${editando ? (editando.nome_fantasia || editando.razao_social) : ''}`} largo>
        {editando && <EditarPerfil empresa={editando} perfil={perfis.data?.find((x) => x.empresa_id === editando.empresa_id)} aoFechar={() => setEditando(null)} />}
      </Modal>
    </>
  )
}

function Item({ icone: Icone, perigo, onSelect, children }: { icone: typeof Plus; perigo?: boolean; onSelect: () => void; children: React.ReactNode }) {
  return (
    <Menu.Item onSelect={onSelect} className={cn('flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-muted', perigo && 'text-red-600 dark:text-red-400')}>
      <Icone className="h-4 w-4" />{children}
    </Menu.Item>
  )
}
