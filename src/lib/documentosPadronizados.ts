import { htmlDocumento } from './documentoHtml'
export interface ModeloDocumento { id: string; nome: string; categoria: 'proposta' | 'declaracao'; texto: string }
export interface ItemProposta { numero: string; descricao: string; unidade: string; marca: string; quantidade: string; valor: string; incluir?: boolean }
export interface OpcoesDocumento { cor: string; estilo: 'executivo' | 'classico'; logo: string; mostrarMarca: boolean; mostrarAssinatura: boolean; observacoes: string; dadosBancarios: string }
export const OPCOES_DOCUMENTO: OpcoesDocumento = { cor: '#17334b', estilo: 'executivo', logo: '', mostrarMarca: true, mostrarAssinatura: true, observacoes: '', dadosBancarios: '' }
export function validarOpcoesDocumento(parcial: Partial<OpcoesDocumento> = {}): OpcoesDocumento {
  const o = { ...OPCOES_DOCUMENTO, ...parcial }
  if (!/^#[\da-f]{6}$/i.test(o.cor)) throw new Error('Cor da proposta inválida.')
  if (!['executivo', 'classico'].includes(o.estilo)) throw new Error('Estilo da proposta inválido.')
  if (o.logo && (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(o.logo) || o.logo.length > 2_800_000)) throw new Error('Use uma logo PNG ou JPG de até 2 MB.')
  if (typeof o.observacoes !== 'string' || typeof o.dadosBancarios !== 'string') throw new Error('Condições adicionais inválidas.')
  return o
}
export const MODELOS_DOCUMENTO: ModeloDocumento[] = [
  { id: 'proposta', nome: 'Proposta comercial', categoria: 'proposta', texto: 'Apresentamos nossa proposta para {{objeto}}, em atendimento ao processo {{processo}} do órgão {{orgao}}.\n\nOs preços incluem os custos necessários ao fornecimento, conforme as especificações dos itens e as condições comerciais desta proposta.' },
  { id: 'habilitacao', nome: 'Declaração de atendimento à habilitação', categoria: 'declaracao', texto: 'A empresa {{razao_social}}, CNPJ {{cnpj}}, por seu representante {{representante}}, declara, para o processo {{processo}} do órgão {{orgao}}, que atende aos requisitos de habilitação exigidos no respectivo edital e que as informações apresentadas são verdadeiras.' },
  { id: 'impedimento', nome: 'Declaração de ausência de impedimento', categoria: 'declaracao', texto: 'A empresa {{razao_social}}, CNPJ {{cnpj}}, por seu representante {{representante}}, declara, para o processo {{processo}} do órgão {{orgao}}, que não possui impedimento para participar desta licitação e que comunicará qualquer fato superveniente que altere esta condição.' },
  { id: 'independente', nome: 'Declaração de elaboração independente', categoria: 'declaracao', texto: 'A empresa {{razao_social}}, CNPJ {{cnpj}}, por seu representante {{representante}}, declara que a proposta apresentada ao órgão {{orgao}}, no processo {{processo}}, foi elaborada de forma independente, sem combinação de preços ou condições com outros participantes.' },
]
export const CAMPOS_MODELO = ['razao_social', 'cnpj', 'endereco', 'email', 'telefone', 'representante', 'orgao', 'processo', 'objeto', 'local', 'data', 'validade', 'entrega', 'pagamento'] as const
export type DadosDocumento = Record<typeof CAMPOS_MODELO[number], string>
export function preencherModelo(texto: string, dados: DadosDocumento): string {
  return texto.replace(/\{\{\s*(\w+)\s*\}\}/g, (token: string, chave: string, inicio: number) => {
    if (!(CAMPOS_MODELO as readonly string[]).includes(chave)) throw new Error(`Campo desconhecido no modelo: ${chave}`)
    const valor = dados[chave as keyof DadosDocumento]?.trim()
    if (!valor) throw new Error(`Preencha o campo ${chave.replace(/_/g, ' ')}.`)
    // O objeto do edital pode vir como frase completa, enquanto o modelo o usa no meio de uma frase.
    // Não muda o dado salvo nem a pontuação de abreviações comuns, nomes ou campos restantes.
    if (chave === 'objeto') {
      const seguinte = texto[inicio + token.length]
      if (seguinte === '.' && valor.endsWith('.')) return valor.slice(0, -1)
      if (/^[,;:]$/.test(seguinte ?? '')) {
        const fimDeFrase = /[\p{L}]{4,}\.$/u.test(valor) && !/\b(?:ltda|eireli)\.$/i.test(valor)
        if (fimDeFrase || /[,;:]$/.test(valor)) return valor.slice(0, -1)
      }
    }
    return valor
  })
}
export function numeroDocumento(texto: string): number {
  const t = texto.trim()
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,4})?$/.test(t)) throw new Error('Quantidade ou preço inválido. Use o formato 1.234,56.')
  const n = Number(t.replace(/\./g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) throw new Error('Quantidade ou preço inválido.')
  return n
}
export function totaisProposta(itens: ItemProposta[]) {
  if (!itens.length) throw new Error('Inclua pelo menos um item na proposta.')
  const escalado = (texto: string) => {
    numeroDocumento(texto)
    const [inteiro, fracao = ''] = texto.trim().replace(/\./g, '').split(',')
    return BigInt(inteiro) * 10000n + BigInt(fracao.padEnd(4, '0'))
  }
  const centavos = itens.map((i, n) => {
    const id = i.numero.trim() || String(n + 1)
    if (!i.descricao.trim() || !i.unidade.trim()) throw new Error(`Preencha a descrição e a unidade do item ${id}.`)
    if (!i.quantidade.trim()) throw new Error(`Informe a quantidade do item ${id}.`)
    if (!i.valor.trim()) throw new Error(`Informe o preço unitário do item ${id}.`)
    const qtd = escalado(i.quantidade), valor = escalado(i.valor)
    if (qtd <= 0n) throw new Error('A quantidade deve ser maior que zero.')
    // Quantidade e unitário têm quatro casas. Arredonda metade para cima, sem ponto flutuante.
    const total = (qtd * valor + 500000n) / 1000000n
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('O total do item excede o valor permitido.')
    return total
  })
  const total = centavos.reduce((a, b) => a + b, 0n)
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('O total da proposta excede o valor permitido.')
  return { itens: centavos.map((v) => Number(v) / 100), total: Number(total) / 100 }
}
export function gerarDocumento(modelo: ModeloDocumento, dados: DadosDocumento, itens: ItemProposta[], parcial: Partial<OpcoesDocumento> = {}): string {
  const o = validarOpcoesDocumento(parcial)
  for (const k of ['razao_social', 'cnpj', 'orgao', 'processo', 'local', 'data'] as const) if (!dados[k].trim()) throw new Error(`Preencha o campo ${k.replace(/_/g, ' ')}.`)
  if (o.mostrarAssinatura && !dados.representante.trim()) throw new Error('Preencha o campo representante.')
  const selecionados = itens.filter((i) => i.incluir !== false)
  const texto = preencherModelo(modelo.texto, dados)
  const totais = modelo.categoria === 'proposta' ? totaisProposta(selecionados) : null
  return htmlDocumento(modelo, dados, selecionados, o, texto, totais)
}

/** O número do processo identifica a exportação, sem barras ou caracteres de caminho. */
export function nomeArquivoDocumento(titulo: string, processo: string, extensao: 'pdf' | 'html'): string {
  const parte = (texto: string, limite: number) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, limite).replace(/^-+|-+$/g, '')
  return [parte(titulo, 80) || 'documento', parte(processo, 40)].filter(Boolean).join('-') + '.' + extensao
}
