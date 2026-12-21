import { PreviaModalidade } from './LiberacaoModalidade'
import { avisoDesligarModalidade } from './liberacaoModalidadeRegras'
import type { EtiquetaFuncionalidade } from '@/lib/etiquetasFuncionalidades'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Eye, EyeOff, FlaskConical, Hourglass } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { consultarComLimite } from '@/lib/conexao'
import { padraoSemCadastro, type EstadoModulo } from '@/lib/modulos'
import { padraoPortalPorId } from '@/lib/portaisVisibilidade'
import { padraoRecurso } from '@/lib/recursos'
import { cn } from '@/lib/utils'
import { Button, Carregando, Input, Modal } from '@/components/ui'

/** Liberação de uma funcionalidade (ou de um mercado: id "mercado-<id>"), igual em todo o master. */
export interface Registro { estado: EstadoModulo; orgs_teste: string[]; planos?: string[]; updated_at?: string; etiqueta?: EtiquetaFuncionalidade | null }
export interface OrgLiberacao { id: string; nome: string; dono_email: string | null; plano: string }
export interface PlanoLiberacao { id: string; nome: string; ativo: boolean }
export interface ItemLiberacao { id: string; rotulo: string }

/** Mesma regra do banco (public.modulo_liberado). */
export function estadoPadraoDoItem(id: string): EstadoModulo {
  return padraoPortalPorId(id) ?? padraoRecurso(id) ?? padraoSemCadastro(id) ?? 'oculto'
}

export function liberadoPara(reg: Registro | undefined, org: Pick<OrgLiberacao, 'id' | 'plano'>, id?: string): boolean {
  if (!reg) return !!id && estadoPadraoDoItem(id) === 'liberado'
  if (reg.estado === 'liberado') return true
  return reg.estado === 'teste' && (reg.orgs_teste.includes(org.id) || (reg.planos ?? []).includes(org.plano))
}

export const ESTADOS: { id: EstadoModulo; rotulo: string; ajuda: string; icone: typeof Eye; cor: string }[] = [
  { id: 'liberado', rotulo: 'Liberado', ajuda: 'Todos os clientes veem e usam', icone: Eye, cor: 'border-emerald-500/60 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' },
  { id: 'teste', rotulo: 'Plano/cliente', ajuda: 'Só os planos e clientes escolhidos (o que cada um paga)', icone: FlaskConical, cor: 'border-sky-500/60 bg-sky-500/10 text-sky-600 dark:text-sky-300' },
  { id: 'em_breve', rotulo: 'Em breve', ajuda: 'Aparece, sem abrir', icone: Hourglass, cor: 'border-amber-500/60 bg-amber-500/10 text-amber-600 dark:text-amber-300' },
  { id: 'oculto', rotulo: 'Oculto', ajuda: 'Ninguém vê', icone: EyeOff, cor: 'border-zinc-500/60 bg-zinc-500/10 text-zinc-600 dark:text-zinc-300' },
]

/** Os 4 botões de estado (Liberado · Plano/cliente · Em breve · Oculto). */
export function SeletorEstado({ item, atual, disabled, aoEscolher, compacto }: {
  item: ItemLiberacao; atual: EstadoModulo; disabled?: boolean; aoEscolher: (e: EstadoModulo) => void; compacto?: boolean
}) {
  return <div role="radiogroup" aria-label={`Estado de ${item.rotulo}`} className={cn('grid shrink-0 gap-1.5', compacto ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')}>
    {ESTADOS.map((e) => <button key={e.id} type="button" role="radio" aria-checked={atual === e.id} title={e.ajuda} disabled={disabled}
      onClick={(ev) => { ev.stopPropagation(); if (e.id !== atual || e.id === 'teste') aoEscolher(e.id) }}
      className={cn('inline-flex h-9 items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors disabled:opacity-50',
        atual === e.id ? e.cor : 'border-border text-muted-foreground hover:bg-muted')}>
      <e.icone className="h-3.5 w-3.5" />{e.rotulo}
    </button>)}
  </div>
}

/** Dados e ações de liberação (aba Funcionalidades e master de Mercados usam o mesmo). */
export function useLiberacao(registros: Record<string, Registro> | undefined, invalidar: string[][] = []) {
  const qc = useQueryClient()
  const orgs = useQuery({ queryKey: ['admin-orgs'], retry: false, queryFn: async () => {
    const { data, error } = await consultarComLimite(signal => supabase.rpc('admin_organizacoes').abortSignal(signal)); if (error) throw error; return data as OrgLiberacao[]
  } })
  const planos = useQuery({ queryKey: ['admin-planos-lista'], retry: false, queryFn: async () => {
    const { data, error } = await consultarComLimite(signal => supabase.from('plataforma_planos').select('id,nome,ativo').order('mensal_centavos').abortSignal(signal)); if (error) throw error
    return (data ?? []).filter((p) => !['trial', 'cancelado'].includes(p.id)) as PlanoLiberacao[]
  } })
  const [ocupado, setOcupado] = useState('')
  const [teste, setTeste] = useState<{ item: ItemLiberacao; orgs: string[]; planos: string[] } | null>(null)
  const [busca, setBusca] = useState('')

  const estado = (id: string): EstadoModulo => registros?.[id]?.estado ?? estadoPadraoDoItem(id)
  const atualizar = () => { for (const k of [['admin-modulos'], ['modulos-org'], ['etiquetas-org'], ['admin-mercados'], ['mercados-catalogo'], ...invalidar]) void qc.invalidateQueries({ queryKey: k }) }
  const abrirTeste = (item: ItemLiberacao) => setTeste({ item, orgs: registros?.[item.id]?.orgs_teste ?? [], planos: registros?.[item.id]?.planos ?? [] })

  async function salvar(item: ItemLiberacao, novo: EstadoModulo, orgsTeste?: string[], planosEscolhidos?: string[]) {
    const atual = estado(item.id)
    if (novo === 'teste' && !orgsTeste) { abrirTeste(item); return }
    if (novo === 'liberado' && atual !== 'liberado' && !confirm(`Liberar "${item.rotulo}" para todos os clientes agora?`)) return
    if (item.id.startsWith('modalidade-')) {
      if (novo === 'teste' && atual === 'liberado' && !window.confirm('A liberação geral será substituída pelos planos e clientes selecionados. Os demais, inclusive futuros, deixarão de ter acesso. Salvar?')) return
      if ((novo === 'em_breve' || (novo === 'oculto' && atual !== 'liberado')) && (atual === 'teste' || atual === 'liberado')
        && !window.confirm('A modalidade ficará indisponível para pesquisa pelos clientes que podem usá-la hoje. Confirmar?')) return
    }
    if (novo === 'oculto' && atual === 'liberado' && !confirm(`Ocultar "${item.rotulo}"? Os clientes deixam de ver e de abrir (os dados continuam guardados).`)) return
    setOcupado(item.id)
    try {
      const { error } = await consultarComLimite(signal => supabase.rpc('admin_salvar_modulo', { p_id: item.id, p_estado: novo, p_orgs: orgsTeste ?? registros?.[item.id]?.orgs_teste ?? [],
        ...(planosEscolhidos && (planosEscolhidos.length || registros?.[item.id]?.planos?.length) ? { p_planos: planosEscolhidos } : {}) }).abortSignal(signal))
      if (error) throw error
      await atualizar()
      toast.success(`${item.rotulo}: ${ESTADOS.find((e) => e.id === novo)!.rotulo.toLowerCase()}.`)
      setTeste(null)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado('') }
  }

  async function porCliente(item: ItemLiberacao, org: OrgLiberacao, liberar: boolean) {
    // O RPC antigo inicializa recursos sem registro como ocultos. Não envie por aqui um padrão liberado.
    if (!registros?.[item.id] && estadoPadraoDoItem(item.id) === 'liberado') return
    if (item.id.startsWith('modalidade-') && !liberar && !window.confirm(`Desligar "${item.rotulo}" para ${org.nome}? ${avisoDesligarModalidade(registros?.[item.id],org)}`)) return
    setOcupado(item.id)
    try {
      const { error } = await consultarComLimite(signal => supabase.rpc('admin_modulo_cliente', { p_id: item.id, p_org: org.id, p_liberar: liberar }).abortSignal(signal))
      if (error) throw error
      await atualizar()
      toast.success(`${item.rotulo}: ${liberar ? 'liberado' : 'bloqueado'} para ${org.nome}.`)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado('') }
  }

  const nomePlano = (id: string) => planos.data?.find((p) => p.id === id)?.nome ?? id
  const nomeOrg = (id: string) => orgs.data?.find((o) => o.id === id)?.nome ?? 'Organização removida'
  /** "Planos: Pro · clientes: X, Y · alterar" */
  const resumo = (id: string) => {
    const o = registros?.[id]?.orgs_teste ?? [], p = registros?.[id]?.planos ?? []
    return `${p.length ? `Planos: ${p.map(nomePlano).join(', ')}` : 'Nenhum plano'}${o.length ? ` · clientes: ${o.length > 3 ? `${o.slice(0, 3).map(nomeOrg).join(', ')} e mais ${o.length - 3}` : o.map(nomeOrg).join(', ')}` : ''}`
  }
  const orgsFiltradas = (orgs.data ?? []).filter((o) => !busca.trim() || `${o.nome} ${o.dono_email ?? ''}`.toLowerCase().includes(busca.trim().toLowerCase()))

  const modalidade = !!teste?.item.id.startsWith('modalidade-')
  const previaIncompleta = modalidade && (!orgs.isSuccess || !planos.isSuccess)
  const modal = <Modal aberto={!!teste} aoFechar={() => { if (!ocupado) setTeste(null) }} titulo={`Quem pode usar "${teste?.item.rotulo ?? ''}"?`}>
    {teste && <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-medium">Planos que incluem (o que o cliente paga)</p>
        <div className="flex flex-wrap gap-2">{(planos.data ?? []).map((p) => {
          const marcado = teste.planos.includes(p.id)
          return <button key={p.id} type="button" aria-pressed={marcado} onClick={() => setTeste({ ...teste, planos: marcado ? teste.planos.filter((x) => x !== p.id) : [...teste.planos, p.id] })}
            className={cn('rounded-full border px-3 py-1.5 text-sm transition-colors', marcado ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}>{p.nome}{!p.ativo && ' (inativo)'}</button>
        })}</div>
      </div>
      <p className="text-sm font-medium">E também estes clientes (liberação avulsa ou teste)</p>
      <Input placeholder="Buscar organização ou e-mail" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar organização" />
      <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
        {orgs.isLoading && <Carregando />}
        {orgsFiltradas.map((o) => <label key={o.id} className="flex cursor-pointer items-center gap-3 rounded px-2 py-2 hover:bg-muted">
          <input type="checkbox" checked={teste.orgs.includes(o.id)} onChange={(e) => setTeste({ ...teste, orgs: e.target.checked ? [...teste.orgs, o.id] : teste.orgs.filter((x) => x !== o.id) })} />
          <span className="min-w-0"><span className="block truncate text-sm font-medium">{o.nome}</span><span className="block truncate text-xs text-muted-foreground">{o.dono_email}</span></span>
        </label>)}
        {!orgs.isLoading && !orgsFiltradas.length && <p className="p-2 text-sm text-muted-foreground">Nenhuma organização encontrada.</p>}
      </div>
      {modalidade&&<PreviaModalidade key={teste.item.id} clientes={orgs.data ?? []} atual={registros?.[teste.item.id]}
        proposta={{estado:'teste',orgs_teste:teste.orgs,planos:teste.planos}}
        semCadastro={Object.keys(registros ?? {}).some(id=>id.startsWith('modalidade-'))?'oculto':'liberado'} indisponivel={previaIncompleta} />}
      <Button disabled={previaIncompleta} carregando={ocupado === teste.item.id} onClick={() => salvar(teste.item, 'teste', teste.orgs, teste.planos)}>Salvar: {teste.planos.length} plano(s) e {teste.orgs.length} cliente(s)</Button>
    </div>}
  </Modal>

  return { orgs, planos, ocupado, estado, salvar, porCliente, abrirTeste, nomePlano, nomeOrg, resumo, modal }
}
