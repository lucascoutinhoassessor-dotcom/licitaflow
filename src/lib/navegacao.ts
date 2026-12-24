import {
  FileSpreadsheet,
  Bot,
  Headphones,
  Bell,
  BarChart3,
  CreditCard,
  Building2,
  CalendarClock,
  ListChecks,
  FileCheck2,
  FileSignature,
  Gavel,
  LayoutDashboard,
  Radar,
  Radio,
  MonitorDown,
  Settings,
  Users,
  Wallet,
  Briefcase,
  LineChart,
  SearchCheck,
  ListX,
  FileX2,
  FileSearch,
  ScrollText,
  Tag,
  MapPinned,
  Scale,
  FileText,
  GraduationCap,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { abaOportunidadesDaUrl, abasOportunidadesLiberadas, ROTA_OPORTUNIDADES } from './abasOportunidades'
import type { Estados } from './modulos'
import type { EtiquetaFuncionalidade } from './etiquetasFuncionalidades'

export interface ItemNav {
  rota: string
  rotulo: string
  icone: LucideIcon
  /** fase do plano em que o módulo é entregue; ausente = disponível */
  fase?: string
  etiqueta?: EtiquetaFuncionalidade
  descricao?: string
}

export interface GrupoNav {
  id: string
  rotulo: string
  /** rótulo da barra inferior do celular, quando o completo não cabe */
  curto?: string
  icone: LucideIcon
  itens: ItemNav[]
}

const PAINEL: ItemNav = { rota: '/app', rotulo: 'Painel', icone: LayoutDashboard }

export const IA: ItemNav = {
  rota: '/app/agentes',
  rotulo: 'Agentes de IA',
  icone: Bot,
  fase: 'F2–F5',
  descricao: 'Radar, Leitor de editais, Cotador, Jurídico, Sentinela e Termômetro de Pagamento trabalhando por você todos os dias.',
}

const JURIDICO = 'Minutas de impugnação, esclarecimento, intenção de recurso, recurso e contrarrazões com base na Lei 14.133, preenchidas com os dados do processo e com o prazo legal calculado.'

/** Menus agrupados da barra superior (computador) e da barra inferior (celular). */
export const GRUPOS_NAV: GrupoNav[] = [
  {
    id: 'oportunidades',
    rotulo: 'Oportunidades',
    curto: 'Editais',
    icone: Radar,
    itens: [
      {
        rota: ROTA_OPORTUNIDADES,
        rotulo: 'Encontrar oportunidades',
        icone: Radar,
        descricao: 'Busca de oportunidades nos portais de compras com filtros e importação para Processos.',
      },
    ],
  },
  {
    id: 'negocios',
    rotulo: 'Negócios',
    icone: Briefcase,
    itens: [
      {
        rota: '/app/processos',
        rotulo: 'Processos',
        icone: Gavel,
        descricao: 'Funil e kanban dos processos: captação, análise, proposta, disputa, habilitação, recurso e resultado, com itens, preços-limite e linha do tempo.',
      },
      {
        rota: '/app/prazos',
        rotulo: 'Agenda e prazos',
        icone: CalendarClock,
        descricao: 'Calendário de sessões, impugnações, esclarecimentos, recursos, entregas e vigências, com alertas por e-mail e WhatsApp.',
      },
      {
        rota: '/app/contratos',
        rotulo: 'Contratos',
        icone: FileSignature,
        descricao: 'Contratos e atas de registro de preço, empenhos, entregas, saldos e vigências do pós-pregão.',
      },
      {
        rota: '/app/financeiro',
        rotulo: 'Financeiro',
        icone: Wallet,
        descricao: 'Faturamento, notas fiscais, recebimentos e prazo médio de pagamento por órgão.',
      },
      {
        rota: '/app/planilhas',
        rotulo: 'Planilhas',
        icone: FileSpreadsheet,
        descricao: 'Curva ABC dos itens de cada processo e planilhas de orçamento de engenharia (com e sem BDI, cronograma), com exportação para Excel e PDF.',
      },
    ],
  },
  {
    id: 'analise',
    rotulo: 'Análise',
    icone: LineChart,
    itens: [
      {
        rota: '/app/analise-mercado',
        rotulo: 'Análise de mercado',
        icone: MapPinned,
        descricao: 'Valor contratado por estado e por mês, principais órgãos, empresas vencedoras e marcas de um produto ou serviço.',
      },
      {
        rota: '/app/analise-empresas',
        rotulo: 'Análise de empresas',
        icone: SearchCheck,
        descricao: 'Por CNPJ: contratos ganhos, valores, órgãos e estados onde cada empresa vende para o governo.',
      },
      {
        rota: '/app/historico-precos',
        rotulo: 'Histórico de preços',
        icone: Tag,
        descricao: 'Preços homologados nas compras públicas, com marca, fornecedor e órgão.',
      },
      { rota: '/app/relatorios', rotulo: 'Relatórios', icone: BarChart3 },
    ],
  },
  {
    id: 'juridico',
    rotulo: 'Jurídico',
    icone: Scale,
    itens: [
      { rota: '/app/juridico/impugnacao', rotulo: 'Impugnação', icone: FileText, descricao: JURIDICO },
      { rota: '/app/juridico/esclarecimento', rotulo: 'Esclarecimento', icone: FileText, descricao: JURIDICO },
      { rota: '/app/juridico/intencao-recurso', rotulo: 'Intenção de recurso', icone: FileText, descricao: JURIDICO },
      { rota: '/app/juridico/recurso', rotulo: 'Recurso', icone: FileText, descricao: JURIDICO },
      { rota: '/app/juridico/contrarrazoes', rotulo: 'Contrarrazões', icone: FileText, descricao: JURIDICO },
    ],
  },
  {
    id: 'disputa',
    rotulo: 'Disputa',
    icone: Radio,
    itens: [
      {
        rota: '/app/pregao-ao-vivo',
        rotulo: 'Pregão ao Vivo',
        icone: Radio,
        descricao: 'Programa instalado que acompanha a sala de disputa em tempo real e dá os lances: mensagens do pregoeiro, convocações com prazo, fases, lances e posição.',
      },
      {
        rota: '/app/pregao-ao-vivo/instalar',
        rotulo: 'Instalar o programa',
        icone: MonitorDown,
        descricao: 'Baixe o instalador do Pregão ao Vivo para Windows: um arquivo só, que abre e instala tudo.',
      },
    ],
  },
]

/** Menu do usuário (canto superior direito) e "Mais" no celular. */
export const NAV_CONTA: ItemNav[] = [
  {rota:'/mercados',rotulo:'Mercados especializados',icone:MapPinned,descricao:'Área à parte, em licitaforce.com.br/mercados: imóveis, leilões e outros segmentos contratados separadamente.'},
  {
    rota: '/app/documentos',
    rotulo: 'Documentos',
    icone: FileCheck2,
    descricao: 'Certidões e documentos de habilitação com controle de validade e aviso antes de vencer.',
  },
  { rota: '/app/empresas', rotulo: 'Minhas empresas', icone: Building2 },
  { rota: '/app/equipe', rotulo: 'Equipe', icone: Users },
  { rota: '/app/plano', rotulo: 'Meu plano e uso', icone: CreditCard },
  { rota: '/cobrancas', rotulo: 'Cobranças do LicitaForce', icone: Wallet },
  { rota: '/app/mentoria', rotulo: 'Mentoria', icone: GraduationCap, descricao: 'Oportunidades, dicas e metas do seu mentor e o seu desempenho no grupo. Aparece só para quem está num grupo de mentoria.' },
  { rota: '/app/metas', rotulo: 'Metas e pontos', icone: Trophy, descricao: 'Plano de hoje com as metas do dia, metas que a empresa define e as da Mentoria, com pontos, níveis e sequência de dias.' },
  { rota: '/app/quadro', rotulo: 'Quadro informativo', icone: Bell },
  { rota: '/app/sugestoes', rotulo: 'Minhas sugestões', icone: Headphones },
  { rota: '/app/avisos', rotulo: 'Avisos', icone: Bell },
  { rota: '/suporte', rotulo: 'Suporte e sugestões', icone: Headphones },
  { rota: '/app/configuracoes', rotulo: 'Configurações', icone: Settings },
]

// Metadados do link legado: ainda é usado pelo assistente para tarefas sem processo.
const TAREFAS_LEGADO: ItemNav = { rota: '/app/tarefas', rotulo: 'Tarefas', icone: ListChecks, descricao: 'Abra, edite e conclua as tarefas da equipe e as criadas pela IA.' }

/** Lista plana de todos os módulos (usada pela página "em breve"). */
export const NAV_PRINCIPAL: ItemNav[] = [PAINEL, ...GRUPOS_NAV.flatMap((g) => g.itens), IA, ...NAV_CONTA, TAREFAS_LEGADO]

const ICONES_ABAS = { abertas: Radar, desertas: ListX, iminencia: FileX2, atas: ScrollText, localizar: FileSearch }

/** Atalhos do módulo existente, só depois de passar pelo controle de acesso do menu. */
export function comAtalhosOportunidades(grupo: GrupoNav, estados: Estados): GrupoNav {
  const [item] = grupo.itens
  if (grupo.id !== 'oportunidades' || item?.rota !== ROTA_OPORTUNIDADES || item.fase) return grupo
  return { ...grupo, itens: abasOportunidadesLiberadas(estados).map(([id, rotulo]) => ({
    ...item, rota: ROTA_OPORTUNIDADES + '?aba=' + id,
    rotulo: id === 'abertas' ? item.rotulo : rotulo, icone: ICONES_ABAS[id],
  })) }
}

export function itemNavAtivo(item: ItemNav, pathname: string, search: string, itens: ItemNav[]) {
  const [rota, query] = item.rota.split('?')
  if (rota !== ROTA_OPORTUNIDADES || !query) return rotaAtiva(rota, pathname)
  if (pathname.replace(/\/$/, '') !== rota) return false
  const aba = abaOportunidadesDaUrl(new URLSearchParams(search))
  const rotaDaAba = rota + '?aba=' + aba
  return item.rota === (itens.some(i => i.rota === rotaDaAba) ? rotaDaAba : rota + '?aba=abertas')
}

export function rotaAtiva(rota: string, pathname: string) {
  rota = rota.split('?')[0]
  return rota === '/app' ? pathname === '/app' || pathname === '/app/' : pathname === rota || pathname.startsWith(rota + '/')
}
