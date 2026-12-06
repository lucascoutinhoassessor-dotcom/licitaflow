import { textoLimite } from './agentesIA'
import type { Diagnostico } from './saude'

/** Um passo do que o master precisa para o agente Fornecedores com IA funcionar para os clientes. */
export interface Passo { id: string; titulo: string; estado: 'ok' | 'atencao' | 'falha' | 'info'; detalhe: string; link: string; acao: string }

export const AGENTE = 'fornecedores-ia'
export const RECURSO = 'recurso-fornecedores-ia'
const TABELA = 'ia_fornecedores_buscas'

interface Entrada {
  /** Estados salvos em Funcionalidades (admin_modulos). undefined = não foi possível ler. */
  modulos?: Record<string, { estado: string }>
  /** Diagnóstico da Saúde do sistema. undefined = não foi possível ler. */
  diagnostico?: Diagnostico | null
  /** Planos ativos e o limite de buscas por mês de cada um. */
  planos?: { id: string; nome: string; ativo: boolean; limites_ia: Record<string, number | null> | null }[]
  /** Linhas do Consumo de IA no mês (só as do agente contam). */
  consumo?: { org_id: string; agente: string; novas: number }[]
}

const nomeEstado: Record<string, string> = { liberado: 'liberado', teste: 'liberado só para planos/clientes escolhidos', em_breve: 'em breve', oculto: 'oculto' }

/** Monta o passo a passo com o estado real de cada etapa. */
export function passosFornecedores({ modulos, diagnostico, planos, consumo }: Entrada): Passo[] {
  const passos: Passo[] = []

  // 1. Liberação: o módulo "Agentes de IA" e o próprio agente (sem cadastro, o agente nasce liberado).
  if (!modulos) passos.push({ id: 'liberacao', titulo: 'Liberar para os clientes', estado: 'atencao', detalhe: 'Não foi possível ler as liberações agora.', link: '/master/funcionalidades', acao: 'Abrir Funcionalidades' })
  else {
    const agentes = modulos.agentes?.estado ?? 'oculto'
    const proprio = modulos[RECURSO]?.estado ?? 'liberado'
    const estado = agentes === 'liberado' && proprio === 'liberado' ? 'ok' : agentes === 'teste' || proprio === 'teste' ? 'atencao' : 'falha'
    passos.push({
      id: 'liberacao', titulo: 'Liberar para os clientes', estado,
      detalhe: `Módulo "Agentes de IA": ${nomeEstado[agentes] ?? agentes}. Botão "Fornecedores com IA": ${nomeEstado[proprio] ?? proprio}.`
        + (estado === 'ok' ? '' : ' Os dois precisam estar liberados para o cliente ver o agente.'),
      link: '/master/funcionalidades', acao: 'Abrir Funcionalidades',
    })
  }

  // 2. Banco: a tabela das buscas guardadas (migração da cotação de fornecedores).
  if (!diagnostico) passos.push({ id: 'banco', titulo: 'Banco de dados atualizado', estado: 'atencao', detalhe: 'Confira em Saúde do sistema se a atualização do banco deste agente foi aplicada.', link: '/master/saude', acao: 'Abrir Saúde do sistema' })
  else {
    const falta = diagnostico.migracoes.problemas.find((m) => m.faltando.some((k) => k.includes(TABELA)))
    passos.push(falta
      ? { id: 'banco', titulo: 'Banco de dados atualizado', estado: 'falha', detalhe: `Falta aplicar a atualização ${falta.arquivo}. Sem ela, as buscas não ficam guardadas e o agente responde com erro.`, link: '/master/saude', acao: 'Corrigir em Saúde do sistema' }
      : { id: 'banco', titulo: 'Banco de dados atualizado', estado: 'ok', detalhe: 'A tabela das buscas guardadas existe no banco.', link: '/master/saude', acao: 'Ver Saúde do sistema' })
  }

  // 3. IA: opcional. Sem IA a busca funciona só com a nota calculada.
  const ia = diagnostico?.configuracoes.find((c) => c.id === 'ia-agentes')
  passos.push(ia?.estado === 'ok'
    ? { id: 'ia', titulo: 'IA dos agentes', estado: 'ok', detalhe: `${ia.detalhe} A IA explica cada fornecedor, sugere marcas e escreve o pedido de cotação.`, link: '/master/ias-agentes', acao: 'Ver conexão' }
    : { id: 'ia', titulo: 'IA dos agentes (opcional)', estado: 'atencao', detalhe: ia ? 'Sem IA ativa: a busca funciona só com a nota calculada, sem explicações, marcas sugeridas nem mensagem de cotação pronta. Quem usa a própria chave continua com IA.' : 'Ative uma conexão nesta página para a IA explicar os fornecedores e escrever o pedido de cotação.', link: '/master/ias-agentes', acao: 'Conectar IA' })

  // 4. Planos: buscas por mês. Chave ausente = não incluído.
  if (!planos) passos.push({ id: 'planos', titulo: 'Buscas por mês em cada plano', estado: 'atencao', detalhe: 'Não foi possível ler os planos agora.', link: '/master/planos', acao: 'Abrir Planos' })
  else {
    const ativos = planos.filter((p) => p.ativo && p.id !== 'cancelado')
    const limite = (p: (typeof ativos)[number]) => (p.limites_ia && AGENTE in p.limites_ia ? p.limites_ia[AGENTE] : 0)
    const incluidos = ativos.filter((p) => limite(p) !== 0)
    passos.push({
      id: 'planos', titulo: 'Buscas por mês em cada plano', estado: incluidos.length ? 'ok' : 'falha',
      detalhe: (ativos.length ? ativos.map((p) => `${p.nome}: ${textoLimite(limite(p))}`).join(' · ') : 'Nenhum plano ativo.')
        + (incluidos.length ? '. Exceções para um cliente ficam na ficha dele (Clientes → cliente → Agentes de IA).' : '. Nenhum plano inclui o agente: os clientes veem "Não incluído no seu plano".'),
      link: '/master/planos', acao: 'Ajustar em Planos',
    })
  }

  // 5. Uso no mês.
  if (consumo) {
    const linhas = consumo.filter((l) => l.agente === AGENTE)
    const buscas = linhas.reduce((s, l) => s + Number(l.novas ?? 0), 0)
    const clientes = new Set(linhas.filter((l) => l.novas > 0).map((l) => l.org_id)).size
    passos.push({ id: 'uso', titulo: 'Uso neste mês', estado: 'info', detalhe: buscas ? `${buscas} busca(s) de ${clientes} cliente(s).` : 'Nenhuma busca neste mês ainda.', link: '/master/consumo-ia', acao: 'Ver Consumo de IA' })
  }
  return passos
}
