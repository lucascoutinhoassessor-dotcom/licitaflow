import type { EstadoModulo, Estados } from './modulos'
import { RECURSOS_INDIVIDUAIS } from './recursosIndividuais'
import { RECURSOS_DOCUMENTAIS } from './recursosDocumentais'
import { RECURSOS_OPORTUNIDADES_PROCESSOS } from './recursosOportunidadesProcessos'

/** Um botão ou ação dentro de uma tela que o master pode liberar, testar, deixar em breve ou ocultar. */
export interface RecursoCatalogo {
  id: `recurso-${string}`
  rotulo: string
  /** Tela onde o recurso aparece (vira o grupo no painel master). */
  tela: string
  descricao?: string
  /** Estado enquanto o master não salvar nenhum (recurso que já existia antes de virar controlável nasce liberado). */
  padrao?: EstadoModulo
  /** Sem estado explícito, nem falhas de consulta liberam esta função. */
  liberacaoExplicita?: true
}

/**
 * Recursos controláveis, agrupados pela tela. Recurso novo entra aqui e nasce OCULTO para os clientes
 * até o master liberar (igual aos módulos e filtros). Para controlar um botão: <RecursoLiberado id="recurso-...">.
 */
export const CATALOGO_RECURSOS: RecursoCatalogo[] = [
  { id: 'recurso-contratacoes-futuras', tela: 'Análise de mercado', rotulo: 'Contratações futuras (PCA)', descricao: 'Consulta os planos de contratações anuais publicados no PNCP por CNPJ do órgão e ano.', liberacaoExplicita: true },
  ...RECURSOS_DOCUMENTAIS,
  ...RECURSOS_OPORTUNIDADES_PROCESSOS,
  ...RECURSOS_INDIVIDUAIS.map((r): RecursoCatalogo => ({ ...r, padrao: 'liberado' })),
  { id: 'recurso-analise-participacoes-empresa', tela: 'Análise de empresas', rotulo: 'Participações identificadas na ficha', descricao: 'Mostra compras competitivas com participação confirmada, sem estimar perdas ou taxa de vitória.', liberacaoExplicita: true },
  { id: 'recurso-oportunidade-potenciais-empresa', tela: 'Oportunidades', rotulo: 'Potenciais concorrentes e marcas', descricao: 'Dados de compras anteriores em itens de oportunidades. Não indica que as empresas já enviaram proposta neste edital.', liberacaoExplicita: true },
  { id: 'recurso-localizar-edital', tela: 'Oportunidades', rotulo: 'Localizar edital', descricao: 'Atalho que acha um edital pelo número da compra, processo, UASG, código do Compras.gov, CNPJ do órgão ou link do PNCP.' },
  { id: 'recurso-sem-vencedor', tela: 'Oportunidades', rotulo: 'Itens sem vencedor', descricao: 'Editais com itens desertos (ninguém propôs) ou fracassados (nenhuma proposta aceita) nas sessões recentes.' },
  { id: 'recurso-sem-vencedor-portal', tela: 'Oportunidades', rotulo: 'Itens sem vencedor por portal', descricao: 'Escolher o portal (Portal de Compras Públicas, Compras.gov, Compras MG...).' },
  { id: 'recurso-atas-registro-preco', tela: 'Oportunidades', rotulo: 'Atas de registro de preço', descricao: 'Aba com as atas de registro de preço vigentes do PNCP, atualizadas pela coleta, com filtro de adesão (carona), vencimento, UF e os fornecedores vencedores.', liberacaoExplicita: true },
  { id: 'recurso-proximas-disputas', tela: 'Oportunidades', rotulo: 'Próximas disputas', descricao: 'Atalhos para editais que ainda vão abrir: hoje, amanhã, 7 e 30 dias, e por portal.' },
  { id: 'recurso-importar-oportunidade', tela: 'Oportunidades', rotulo: 'Adicionar aos processos', descricao: 'Importar um edital da busca para a lista de processos da empresa.' },
  { id: 'recurso-codigo-comprasnet', tela: 'Oportunidades', rotulo: 'Copiar UASG e número da compra', descricao: 'Botões que copiam a UASG e o número da compra do Compras.gov.' },
  { id: 'recurso-inverter-ordem', tela: 'Listas', rotulo: 'Inverter ordem', descricao: 'Botão que inverte a ordem das listas (mais recentes/mais antigas, mais próximas/mais distantes).' },
  { id: 'recurso-monitorar-processo', tela: 'Processos', rotulo: 'Monitorar com IA', descricao: 'Opção no cartão do Kanban para ligar ou desligar a Sentinela naquele processo.' },
  { id: 'recurso-exportar-csv', tela: 'Relatórios', rotulo: 'Exportar CSV', descricao: 'Baixar o funil de processos em planilha CSV.' },
  { id: 'recurso-fornecedores-ia', tela: 'Agentes de IA', rotulo: 'Fornecedores com IA', descricao: 'Agente que encontra quem já vendeu os itens ao governo, com aderência, contatos e pedido de cotação. Inclui os botões "Encontrar fornecedores" do Cotador e da oportunidade. As buscas por mês ficam em Planos.', padrao: 'liberado' },
  { id: 'recurso-fornecedores-web', tela: 'Agentes de IA', rotulo: 'Fornecedores: pesquisa na internet', descricao: 'A IA dos agentes pesquisa fabricantes, distribuidores, importadores e fornecedores sem histórico em licitações, no Brasil e no exterior, com a busca do provedor (Gemini + Google Search ou Claude + web). O provedor cobra cada pesquisa: libere só para quem deve usar. Cada busca conta no limite mensal de Fornecedores com IA.', liberacaoExplicita: true },
  { id: 'recurso-fornecedores-internacional', tela: 'Agentes de IA', rotulo: 'Fornecedores internacionais', descricao: 'Modos internacional e importação, com atalhos de pesquisa no Alibaba, Made-in-China, Global Sources, DHgate, IndiaMART, 1688, AliExpress e Europages.', padrao: 'liberado' },
  { id: 'recurso-fornecedores-importacao', tela: 'Agentes de IA', rotulo: 'Estimativa de importação', descricao: 'Calculadora do custo nacionalizado (câmbio PTAX, frete, seguro, II, IPI, PIS/COFINS, ICMS e despesas), com premissas editáveis.', padrao: 'liberado' },
  { id: 'recurso-fornecedores-exportar', tela: 'Agentes de IA', rotulo: 'Exportar fornecedores', descricao: 'Baixar o resultado da pesquisa de fornecedores em planilha CSV.', padrao: 'liberado' },
  { id: 'recurso-radar-automatico', tela: 'Agentes de IA', rotulo: 'Radar: adição automática ao funil', descricao: 'Permite ao cliente ligar o modo automático do Radar (leva ao funil, dentro do limite diário que ele definir, as oportunidades com a compatibilidade mínima escolhida). Sem liberação, o cliente usa só o manual e o semiautomático.', liberacaoExplicita: true },
  { id: 'recurso-planilhas-engenharia', tela: 'Planilhas', rotulo: 'Planilhas de engenharia', descricao: 'Orçamento de obras e serviços com e sem BDI, curva ABC, cronograma por etapas e exportação para Excel e PDF, dentro da tela Planilhas. Sem SINAPI/SICRO e sem salvar projetos por enquanto.', liberacaoExplicita: true },
  { id: 'recurso-anotacoes', tela: 'Oportunidades e processos', rotulo: 'Anotações da equipe', descricao: 'Caderno de anotações em cada oportunidade e processo (texto, listas, tabelas e imagens). A IA usa o texto no Planejar com IA, no Acompanhar e no chat.', padrao: 'liberado' },
]

/** Estado de quem ainda não foi salvo pelo master (por padrão, oculto). */
export function padraoRecurso(id: string): EstadoModulo | undefined {
  return CATALOGO_RECURSOS.find((r) => r.id === id)?.padrao
}

/** Atalhos de "Itens sem vencedor" por portal, na ordem do menu (id do portal em portais.ts). */
const EXIGEM_LIBERACAO_EXPLICITA: ReadonlySet<string> = new Set(CATALOGO_RECURSOS.filter(r => r.liberacaoExplicita).map(r => r.id))

export const ATALHOS_PORTAIS = ['pcp', 'comprasnet', 'mg', 'bll', 'licitanet'] as const

/**
 * Estado efetivo de um recurso para o cliente. Igual aos filtros: enquanto nenhum recurso estiver cadastrado no banco
 * (migração não aplicada) ou a consulta falhar, só os recursos legados aparecem; os de liberação explícita ficam fechados.
 * "Em teste" já chega resolvido do banco (liberado para as organizações escolhidas, oculto para as demais).
 */
export function estadoRecurso(estados: Estados, id: string): EstadoModulo {
  if (EXIGEM_LIBERACAO_EXPLICITA.has(id)) return estados?.[id] === 'liberado' ? 'liberado' : 'oculto'
  if (estados === undefined) return 'liberado'
  if (estados === null) return 'oculto'
  if (!Object.keys(estados).some((k) => k.startsWith('recurso-'))) return 'liberado'
  const e = estados[id] ?? padraoRecurso(id)
  return e === 'liberado' || e === 'em_breve' ? e : 'oculto'
}
