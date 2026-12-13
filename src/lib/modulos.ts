import { MapPinned } from 'lucide-react'
import { GRUPOS_NAV, IA, NAV_CONTA, type GrupoNav, type ItemNav } from './navegacao'
import { estadoRecurso } from './recursos'
import { recursoDaRota } from './recursosIndividuais'

export type EstadoModulo = 'liberado' | 'teste' | 'em_breve' | 'oculto'

/**
 * Telas essenciais da conta: sempre disponíveis, não entram no controle de liberação.
 * "Mercados especializados" (/mercados) NÃO é essencial: o master escolhe em Funcionalidades (ou na aba Mercados) se a área aparece.
 */
const ESSENCIAIS = new Set(['empresas', 'equipe', 'plano', 'cobrancas', 'avisos', 'quadro', 'mentoria', 'sugestoes', 'suporte', 'configuracoes'])

/** Identificador do módulo a partir da rota: /app/processos → processos, /suporte → suporte. */
export function idModulo(rota: string): string | null {
  const m = rota.match(/^\/(?:app\/)?([a-z0-9-]+)/)
  if (!m || rota === '/app' || rota === '/app/') return null
  if (m[1] === 'app') return null
  return SUBTELAS[m[1]] ?? m[1]
}

/** Telas internas que não estão no menu: seguem a liberação do módulo de onde são abertas. */
const SUBTELAS: Record<string, string> = { compras: 'historico-precos', tarefas: 'processos' }

export function moduloControlavel(rota: string) {
  const id = idModulo(rota)
  return !!id && !ESSENCIAIS.has(id)
}

export interface ModuloCatalogo { id: string; rotulo: string; grupo: string; descricao?: string; icone: ItemNav['icone'] }

/** Todos os módulos que o master pode liberar, na ordem do menu do cliente. Novos itens do menu entram sozinhos. */
export const CATALOGO_MODULOS: ModuloCatalogo[] = [
  ...GRUPOS_NAV.flatMap((g) => g.itens.map((i) => ({ i, grupo: g.rotulo }))),
  { i: IA, grupo: 'Inteligência artificial' },
  ...NAV_CONTA.map((i) => ({ i, grupo: 'Conta' })),
]
  .filter(({ i }) => moduloControlavel(i.rota))
  .map(({ i, grupo }) => ({ id: idModulo(i.rota)!, rotulo: i.rotulo, grupo, descricao: i.descricao, icone: i.icone }))
  // Vários itens do menu na mesma área (/app/juridico/recurso, /app/juridico/impugnacao…) = um módulo só, com o nome do grupo.
  .reduce<ModuloCatalogo[]>((lista, m) => {
    const igual = lista.find((x) => x.id === m.id)
    if (igual) { if (igual.id === 'juridico') igual.rotulo = igual.grupo }
    else lista.push(m)
    return lista
  }, [])

/** A área inteira (entrada "Mercados especializados" no menu do usuário), antes de cada mercado. */
export const AREA_MERCADOS: ModuloCatalogo = { id: 'mercados', rotulo: 'Área Mercados especializados (menu do usuário)', grupo: 'Mercados especializados', icone: MapPinned,
  descricao: 'Entrada "Mercados especializados" no menu do usuário e a área licitaforce.com.br/mercados. Oculto: some do menu e a área não abre. Em breve: aparece com o selo, sem abrir. Plano/cliente: só os planos e clientes escolhidos. Cada mercado abaixo tem a sua própria liberação.' }

/** Itens que já existiam sempre visíveis antes de serem controláveis: sem registro no banco, seguem abertos (como no servidor). */
const SEM_CADASTRO: Record<string, EstadoModulo> = { mercados: 'liberado' }
export const padraoSemCadastro = (id: string): EstadoModulo | undefined => SEM_CADASTRO[id]

/** Estados recebidos do banco; null = ainda carregando (esconde o controlável); undefined = indisponível (mostra tudo). */
export type Estados = Record<string, string> | null | undefined

/**
 * Estado efetivo. Módulo que ainda não foi cadastrado no banco (um módulo novo, recém-publicado) nasce OCULTO:
 * só aparece para os clientes quando o master liberar em Funcionalidades.
 * Se a consulta falhar (estados undefined), o menu fica como no código para não travar o app.
 */
export function estadoDe(estados: Estados, rota: string): EstadoModulo {
  if (!moduloControlavel(rota)) return 'liberado'
  if (estados === null) return 'oculto'
  if (estados === undefined) return 'liberado'
  const id = idModulo(rota)!
  const e = estados[id] ?? SEM_CADASTRO[id]
  if (e !== 'liberado' && e !== 'em_breve' && e !== 'teste') return 'oculto'
  const recurso = recursoDaRota(rota)
  if (!recurso) return e
  const individual = estadoRecurso(estados, recurso)
  if (individual === 'oculto') return 'oculto'
  return e === 'em_breve' ? e : individual === 'em_breve' ? individual : e
}

/** Aplica os estados à navegação: oculto some, em breve ganha o selo "em breve". */
export function filtrarItens(itens: ItemNav[], estados: Estados): ItemNav[] {
  return itens.flatMap((i) => {
    const e = estadoDe(estados, i.rota)
    if (e === 'oculto') return []
    if (e === 'em_breve') return [{ ...i, fase: i.fase ?? 'em breve' }]
    // Liberado pelo master: tira o selo "em breve" que vinha fixo no código.
    return [moduloControlavel(i.rota) && estados && estados[idModulo(i.rota)!] === 'liberado' ? { ...i, fase: undefined } : i]
  })
}

export function filtrarGrupos(grupos: GrupoNav[], estados: Estados): GrupoNav[] {
  return grupos.map((g) => ({ ...g, itens: filtrarItens(g.itens, estados) })).filter((g) => g.itens.length > 0)
}
