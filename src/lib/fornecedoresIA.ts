import type { ItemCompra } from './filtrosOportunidades'
import type { ProcessoItem } from '@/types/db'
import { unidadeCurta } from './cotador'

/** Item enviado à busca de fornecedores: precisa do código do catálogo (CATMAT/CATSER ou família PDM). */
export interface ItemBusca { tipo: 'M' | 'S'; codigo: number; exato: boolean; descricao: string; unidade: string | null; quantidade: number | null; numero: number | null }
export interface ItemSemCodigo { descricao: string; numero: number | null }

export interface Receita { situacao: string | null; porte: string | null; nome_fantasia: string | null; uf: string | null; municipio: string | null; cnae: string | null; atividade: string | null; telefone: string | null; email: string | null; abertura: string | null }
export interface FornecedorEncontrado {
  cnpj: string; nome: string; nota: number; aderencia: number; avaliado_pela_ia: boolean
  papel: 'fabricante' | 'distribuidor' | 'revenda' | 'prestador' | 'indefinido'
  itens: number[]; vendas: number; valor: number; ultima_venda: string | null; ufs: { uf: string; n: number }[]; marcas: string[]
  preco_relativo: number | null; vendeu_na_uf: boolean | null; receita: Receita | null; motivos: string[]; cuidados: string[]
}
export interface ResultadoBusca {
  versao: number; gerado_em: string; periodo: { de: string; ate: string }
  itens: (ItemBusca & { vendas: number; fornecedores: number })[]
  fornecedores: FornecedorEncontrado[]; resumo: string; marcas_sugeridas: { marca: string; motivo: string }[]
  estrategia: string[]; mensagem_cotacao: string; avisos: string[]; com_ia: boolean
  // Versão 2 (pesquisa multifonte); ausentes nas buscas antigas.
  modo?: ModoBusca; externos?: FornecedorExterno[]; links?: LinkExterno[]; fontes?: FonteConsultada[]; interpretacao?: Interpretacao | null; mensagem_cotacao_en?: string
}
export interface BuscaFornecedores { id?: string; modo?: ModoBusca; titulo: string; pedido: string; uf: string | null; processo_id?: string | null; controle?: string | null; itens: ItemBusca[]; resultado: ResultadoBusca; created_at: string }

export const MAX_ITENS_BUSCA = 15
export const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
/** Chave única do item na seleção (tipo + código + exato). */
export const chaveItem = (i: ItemBusca) => `${i.tipo}${i.codigo}${i.exato ? 'x' : ''}`
export const NOME_PAPEL: Record<FornecedorEncontrado['papel'], string> = { fabricante: 'Fabricante', distribuidor: 'Distribuidor', revenda: 'Revenda', prestador: 'Prestador de serviço', indefinido: 'Atividade não identificada' }

/** Código exato do item no catálogo do Compras.gov.br, como o edital informa no PNCP. */
export function codigoDoEdital(i: ItemCompra): { tipo: 'M' | 'S'; codigo: number } | null {
  const codigo = Number(i.catalogoCodigoItem)
  const doComprasGov = !i.catalogo || i.catalogo.id === 1 || /compras\.gov/i.test(i.catalogo.nome ?? '')
  if (!doComprasGov || !Number.isInteger(codigo) || codigo <= 0) return null
  return i.materialOuServico === 'S' ? { tipo: 'S', codigo } : i.materialOuServico === 'M' ? { tipo: 'M', codigo } : null
}

/** Itens de uma oportunidade (edital do PNCP) para a busca. */
export function itensDaOportunidade(itens: ItemCompra[]): { itens: ItemBusca[]; semCodigo: ItemSemCodigo[] } {
  const saida: ItemBusca[] = [], semCodigo: ItemSemCodigo[] = []
  for (const i of itens) {
    const descricao = String(i.descricao ?? `Item ${i.numeroItem}`).replace(/\s+/g, ' ').trim().slice(0, 300)
    const c = codigoDoEdital(i)
    if (!c) { semCodigo.push({ descricao, numero: i.numeroItem }); continue }
    saida.push({ ...c, exato: true, descricao, unidade: i.unidadeMedida ? unidadeCurta(i.unidadeMedida) : null, quantidade: Number(i.quantidade) > 0 ? Number(i.quantidade) : null, numero: i.numeroItem })
  }
  return { itens: saida, semCodigo }
}

/**
 * Itens de um processo para a busca, do código mais preciso ao mais amplo: o código exato do edital (PNCP),
 * o código exato usado no estudo do Cotador e, por fim, a família do catálogo escolhida no Cotador.
 */
export function itensDoProcesso(itens: ProcessoItem[], doEdital: Map<number, { tipo: 'M' | 'S'; codigo: number }> = new Map()): { itens: ItemBusca[]; semCodigo: ItemSemCodigo[] } {
  const saida: ItemBusca[] = [], semCodigo: ItemSemCodigo[] = []
  for (const i of itens) {
    const base = { descricao: i.descricao.replace(/\s+/g, ' ').trim().slice(0, 300), unidade: i.unidade, quantidade: Number(i.quantidade) > 0 ? Number(i.quantidade) : null, numero: i.numero_item }
    const edital = i.numero_item != null ? doEdital.get(i.numero_item) : undefined
    if (edital) { saida.push({ ...base, ...edital, exato: true }); continue }
    if (i.mercado?.base === 'item_exato' && i.mercado.codigo_item) { saida.push({ ...base, tipo: i.catalogo_tipo === 'S' ? 'S' : 'M', codigo: i.mercado.codigo_item, exato: true }); continue }
    if (i.catalogo_codigo && i.catalogo_tipo) { saida.push({ ...base, tipo: i.catalogo_tipo, codigo: i.catalogo_codigo, exato: i.catalogo_tipo === 'S' }); continue }
    semCodigo.push({ descricao: base.descricao, numero: i.numero_item })
  }
  return { itens: saida, semCodigo }
}

/** Telefone da Receita em formato de leitura: (11) 3333-4444. */
export function formatarTelefone(t: string | null | undefined): string | null {
  const d = String(t ?? '').replace(/\D/g, '')
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  return d || null
}

/** Link do WhatsApp só para celular (9 dígitos depois do DDD). */
export function linkWhatsapp(t: string | null | undefined, mensagem = ''): string | null {
  const d = String(t ?? '').replace(/\D/g, '')
  if (d.length !== 11 || d[2] !== '9') return null
  return `https://wa.me/55${d}${mensagem ? `?text=${encodeURIComponent(mensagem.slice(0, 1500))}` : ''}`
}

// --- Pesquisa multifonte (versão 2 do resultado) ---------------------------------------------------------
export type ModoBusca = 'inteligente' | 'nacionais' | 'internacionais' | 'fabricantes' | 'distribuidores' | 'com_historico' | 'sem_historico' | 'importacao' | 'produto' | 'especificacao' | 'marca_modelo' | 'oportunidade' | 'cnpj'
export const MODOS_BUSCA: { id: ModoBusca; rotulo: string; ajuda: string; internacional?: boolean; precisaItens?: boolean }[] = [
  { id: 'inteligente', rotulo: 'Pesquisa inteligente', ajuda: 'Todas as fontes disponíveis: governo, internet e plataformas B2B.' },
  { id: 'nacionais', rotulo: 'Nacionais', ajuda: 'Fabricantes, distribuidores e revendas no Brasil.' },
  { id: 'internacionais', rotulo: 'Internacionais', ajuda: 'Fabricantes e exportadores no exterior.', internacional: true },
  { id: 'importacao', rotulo: 'Para importação', ajuda: 'Fornecedores estrangeiros com estimativa do custo nacionalizado.', internacional: true },
  { id: 'fabricantes', rotulo: 'Fabricantes diretos', ajuda: 'Indústrias, OEM/ODM e marca própria.' },
  { id: 'distribuidores', rotulo: 'Distribuidores e atacadistas', ajuda: 'Distribuidores autorizados, atacadistas, importadores e representantes.' },
  { id: 'com_historico', rotulo: 'Com histórico licitatório', ajuda: 'Quem já vendeu o item ao governo (precisa de item com código do catálogo).', precisaItens: true },
  { id: 'sem_historico', rotulo: 'Sem histórico licitatório', ajuda: 'Fornecedores que não aparecem nas vendas ao governo.' },
  { id: 'produto', rotulo: 'Por produto', ajuda: 'Descreva o produto.' },
  { id: 'especificacao', rotulo: 'Por especificação técnica', ajuda: 'Medidas, tensão, material, normas: tudo é obrigatório.' },
  { id: 'marca_modelo', rotulo: 'Por marca e modelo', ajuda: 'Fabricante, distribuidores autorizados e equivalentes.' },
  { id: 'oportunidade', rotulo: 'Por oportunidade', ajuda: 'Usa os itens do edital ou do processo escolhido.' },
  { id: 'cnpj', rotulo: 'Por CNPJ ou razão social', ajuda: 'Dados públicos do CNPJ e o que a internet mostra da empresa.' },
]

export type Verificacao = 'verificado' | 'declarado' | 'estimado' | 'nao_verificado' | 'nao_informado' | 'nao_avaliado'
export interface FornecedorExterno {
  origem: 'web' | 'receita'; nome: string; razao_social: string | null; cnpj: string | null; id_estrangeiro?: string | null
  pais: string | null; nacional: boolean; uf: string | null; cidade: string | null; site: string | null
  telefone: string | null; whatsapp: string | null; email: string | null; tipo: string; produtos: string | null; marca_modelo: string | null
  preco: number | null; moeda: string | null; preco_brl?: number | null; cambio_usado?: { moeda: string; taxa: number; data: string } | null
  moq: number | null; capacidade: string | null; prazo: string | null; exporta_brasil: boolean | null; certificacoes: string[]
  fonte_url: string | null; fonte_na_busca: boolean; compatibilidade: number | null; justificativa: string | null
  cnpj_verificado?: boolean; situacao_cadastral?: string | null; historico_governo?: boolean
  link?: { status: 'ok' | 'protegido' | 'falhou' | 'invalido' | 'sem_link'; codigo?: number; em?: string }
  verificacao: Record<'cadastro' | 'contatos' | 'preco' | 'certificacoes' | 'compatibilidade' | 'link', Verificacao>
  classificacao: { nota: number; criterios: { criterio: string; pontos: number; max: number; motivo: string }[] }
}
export interface LinkExterno { fonte: string; nome: string; escopo: string; idioma: string; url: string; motivo: string; traduzido: boolean }
export interface FonteConsultada { id: string; nome: string; status: 'consultada' | 'falhou' | 'nao_liberada' | 'sem_ia' | 'nao_aplicavel'; detalhe: string }
export interface Interpretacao { produto: string; termos_pt: string[]; termos_en: string[]; termos_zh: string[]; especificacoes: string[]; quantidade: number | null; unidade: string | null; marca_modelo: string | null; escopo: string; com_ia: boolean }

export const NOME_TIPO: Record<string, string> = {
  fabricante: 'Fabricante', industria: 'Indústria', distribuidor: 'Distribuidor', atacadista: 'Atacadista', importador: 'Importador', exportador: 'Exportador',
  representante: 'Representante comercial', revenda: 'Revenda', regional: 'Fornecedor regional', materia_prima: 'Matéria-prima', sob_demanda: 'Fabricação sob demanda',
  oem_odm: 'OEM/ODM e marca própria', marketplace_b2b: 'Marketplace B2B', indefinido: 'Tipo não identificado',
}
export const ROTULO_VERIFICACAO: Record<Verificacao, string> = {
  verificado: 'Verificado', declarado: 'Declarado pelo fornecedor', estimado: 'Estimativa da IA', nao_verificado: 'Não verificado', nao_informado: 'Não informado', nao_avaliado: 'Não avaliado',
}

/** Linha comum para comparar fornecedores do governo e de fora. */
export interface LinhaComparacao { chave: string; nome: string; origem: string; local: string; tipo: string; preco: string; precoBRL: number | null; moq: string; prazo: string; historico: string; nota: number; certificacoes: string; contato: string; fonte: string }
export function linhaDoExterno(f: FornecedorExterno): LinhaComparacao {
  return {
    chave: chaveCarteira(f), nome: f.nome, origem: f.origem === 'receita' ? 'Receita Federal' : 'Internet',
    local: [f.cidade, f.uf, f.pais].filter(Boolean).join(' / ') || 'Não informado', tipo: NOME_TIPO[f.tipo] ?? f.tipo,
    preco: f.preco ? `${f.moeda ?? ''} ${f.preco.toLocaleString('pt-BR')}`.trim() : 'Não informado', precoBRL: f.preco_brl ?? null,
    moq: f.moq ? String(f.moq) : 'Não informado', prazo: f.prazo ?? 'Não informado',
    historico: f.historico_governo ? 'Já vendeu ao governo' : 'Não identificado', nota: f.classificacao?.nota ?? 0,
    certificacoes: f.certificacoes.join(', ') || 'Não informado', contato: [f.email, f.telefone, f.whatsapp].filter(Boolean).join(' · ') || 'Não informado',
    fonte: f.fonte_url ?? f.site ?? '',
  }
}
export function linhaDoGoverno(f: FornecedorEncontrado): LinhaComparacao {
  return {
    chave: `cnpj:${f.cnpj}`, nome: f.receita?.nome_fantasia || f.nome, origem: 'Vendas ao governo',
    local: f.receita?.municipio ? `${f.receita.municipio} / ${f.receita.uf} / Brasil` : 'Brasil', tipo: NOME_PAPEL[f.papel],
    preco: f.preco_relativo == null ? 'Não informado' : `${Math.round(f.preco_relativo * 100)}% da mediana do governo`, precoBRL: null,
    moq: 'Não informado', prazo: 'Não informado', historico: `${f.vendas} venda(s) ao governo`, nota: f.aderencia,
    certificacoes: 'Não informado', contato: [f.receita?.email, formatarTelefone(f.receita?.telefone)].filter(Boolean).join(' · ') || 'Não informado',
    fonte: 'Painel de Preços (Compras.gov.br)',
  }
}

/** Identificador estável na carteira: CNPJ; senão o domínio do site; senão nome + país. */
export function chaveCarteira(f: { cnpj?: string | null; site?: string | null; nome: string; pais?: string | null }): string {
  const cnpj = String(f.cnpj ?? '').replace(/\D/g, '')
  if (cnpj.length === 14) return `cnpj:${cnpj}`
  try { if (f.site) { const d = new URL(f.site).hostname.replace(/^www\./, '').toLowerCase(); if (/^[a-z0-9.-]{3,200}$/.test(d)) return `site:${d}` } } catch { /* sem site válido */ }
  return `nome:${f.nome.trim().toLowerCase().slice(0, 200)}|${(f.pais ?? '').toLowerCase().slice(0, 30)}`
}

const csv = (v: unknown) => { const s = String(v ?? '').replace(/\r?\n/g, ' '); return /[";,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
/** Planilha (CSV com ;) com todos os fornecedores da busca. */
export function csvFornecedores(linhas: LinhaComparacao[]): string {
  const cab = ['Fornecedor', 'Origem', 'Local', 'Tipo', 'Preço anunciado', 'Preço em R$ (estimado)', 'MOQ', 'Prazo', 'Histórico com o governo', 'Nota', 'Certificações', 'Contato', 'Fonte']
  return '\uFEFF' + [cab, ...linhas.map((l) => [l.nome, l.origem, l.local, l.tipo, l.preco, l.precoBRL ?? '', l.moq, l.prazo, l.historico, l.nota, l.certificacoes, l.contato, l.fonte])].map((r) => r.map(csv).join(';')).join('\n')
}

export type Idioma = 'pt' | 'en' | 'es' | 'zh'
/** Modelo de pedido de cotação por idioma (preencha os marcadores). A versão em inglês escrita pela IA, quando houver, vem no resultado. */
export function modeloCotacao(idioma: Idioma, { produto, especificacoes = [], quantidade, unidade, destino }: { produto: string; especificacoes?: string[]; quantidade?: number | null; unidade?: string | null; destino?: string | null }): string {
  const espec = especificacoes.length ? especificacoes.map((e) => `- ${e}`).join('\n') : ''
  const qtd = quantidade ? `${quantidade.toLocaleString('pt-BR')} ${unidade ?? ''}`.trim() : '[QUANTIDADE]'
  if (idioma === 'en') return `Dear Sales Team,\n\nWe are [YOUR COMPANY], from Brazil, and we would like a quotation for:\n\nProduct: ${produto}\n${espec ? `Specifications:\n${espec}\n` : ''}Quantity: ${qtd}\nDestination: ${destino ? `${destino}, Brazil` : 'Brazil'}\n\nPlease include: unit price (FOB and CIF Santos), MOQ, production lead time, packaging, certifications, payment terms and the HS code.\n\nBest regards,\n[YOUR NAME]`
  if (idioma === 'es') return `Estimado equipo comercial:\n\nSomos [SU EMPRESA], de Brasil, y solicitamos una cotización de:\n\nProducto: ${produto}\n${espec ? `Especificaciones:\n${espec}\n` : ''}Cantidad: ${qtd}\nDestino: ${destino ? `${destino}, Brasil` : 'Brasil'}\n\nPor favor indiquen: precio unitario (FOB y CIF Santos), cantidad mínima, plazo de producción, certificaciones, condiciones de pago y código arancelario.\n\nSaludos cordiales,\n[SU NOMBRE]`
  if (idioma === 'zh') return `您好，\n\n我们是巴西的 [公司名称]，希望询价：\n\n产品：${produto}\n${espec ? `规格：\n${espec}\n` : ''}数量：${qtd}\n目的地：巴西${destino ? `（${destino}）` : ''}\n\n请提供：单价（FOB 和 CIF 桑托斯）、最小起订量、生产周期、包装、认证、付款方式和 HS 编码。\n\n谢谢！\n[姓名]`
  return `Olá,\n\nSomos a [SUA EMPRESA] e gostaríamos de uma cotação de:\n\nProduto: ${produto}\n${espec ? `Especificações:\n${espec}\n` : ''}Quantidade: ${qtd}\nLocal de entrega: ${destino ?? '[LOCAL]'}\n\nPor favor, informe preço unitário, prazo de entrega, frete, validade da proposta, garantia e certificações.\n\nObrigado,\n[SEU NOME]`
}
