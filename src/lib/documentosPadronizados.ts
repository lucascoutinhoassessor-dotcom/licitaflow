import { htmlDocumento } from './documentoHtml'
export interface ModeloDocumento {
  id: string
  nome: string
  categoria: 'proposta' | 'declaracao'
  texto: string
  /** Uso condicionado à situação da empresa ou a uma exigência específica do edital. */
  condicional?: boolean
  /** Orientação para a revisão da minuta; não faz parte do documento exportado. */
  quandoUsar?: string
}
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
  {
    id: 'trabalho-menores', nome: 'Declaração sobre trabalho de menores', categoria: 'declaracao',
    quandoUsar: 'Confira a situação da empresa e se o edital pede informar separadamente a existência de aprendizes.',
    texto: 'A empresa {{razao_social}}, inscrita no CNPJ sob o nº {{cnpj}}, por intermédio de {{representante}}, declara, para o processo {{processo}} do órgão {{orgao}}, que não emprega pessoas com menos de 18 anos em atividades noturnas, perigosas ou insalubres, nem pessoas com menos de 16 anos, exceto na condição legal de aprendiz, a partir dos 14 anos. Esta declaração é prestada para fins do art. 68, VI, da Lei nº 14.133/2021 e do art. 7º, XXXIII, da Constituição Federal.',
  },
  {
    id: 'custos-trabalhistas', nome: 'Declaração de integralidade dos custos trabalhistas', categoria: 'declaracao',
    quandoUsar: 'Confirme os custos na composição da proposta e as normas vigentes na data de sua entrega.',
    texto: 'A empresa {{razao_social}}, inscrita no CNPJ sob o nº {{cnpj}}, por intermédio de {{representante}}, declara que a proposta econômica relativa ao processo {{processo}} do órgão {{orgao}} cobre todos os custos necessários ao cumprimento dos direitos trabalhistas aplicáveis. Foram consideradas a Constituição Federal, as leis e normas infralegais, as convenções coletivas de trabalho e os termos de ajustamento de conduta em vigor na data de entrega da proposta, nos termos do art. 63, § 1º, da Lei nº 14.133/2021.',
  },
  {
    id: 'ciencia-edital', nome: 'Declaração de ciência e concordância com o edital', categoria: 'declaracao',
    quandoUsar: 'Use após ler o edital, os anexos e suas atualizações. Não substitui vistoria nem declaração de conhecimento do local.',
    texto: 'A empresa {{razao_social}}, inscrita no CNPJ sob o nº {{cnpj}}, por intermédio de {{representante}}, declara que tomou conhecimento do edital e de seus anexos relativos ao processo {{processo}} do órgão {{orgao}} e concorda com as condições neles estabelecidas.',
  },
  {
    id: 'reserva-cargos', nome: 'Declaração de reserva de cargos (PcD e reabilitados)', categoria: 'declaracao', condicional: true,
    quandoUsar: 'Use se a empresa estiver sujeita à reserva e cumprir a obrigação. Se a reserva não se aplicar, confira a declaração exigida no edital para essa situação.',
    texto: 'A empresa {{razao_social}}, inscrita no CNPJ sob o nº {{cnpj}}, por intermédio de {{representante}}, declara, para o processo {{processo}} do órgão {{orgao}}, que cumpre as obrigações de reserva de cargos para pessoas com deficiência e para pessoas reabilitadas pela Previdência Social que lhe são aplicáveis, nos termos do art. 63, IV, da Lei nº 14.133/2021 e da legislação pertinente.',
  },
  {
    id: 'enquadramento-me-epp', nome: 'Declaração de ME/EPP e limite de contratos', categoria: 'declaracao', condicional: true,
    quandoUsar: 'Use se for solicitar o tratamento favorecido. Confirme o enquadramento atual, as condições do edital e o total de contratos com a Administração no ano da licitação. Para contratos com vigência superior a um ano, considere o valor anual. Não use apenas o porte cadastrado no CNPJ.',
    texto: 'A empresa {{razao_social}}, inscrita no CNPJ sob o nº {{cnpj}}, por intermédio de {{representante}}, declara, para fins do tratamento favorecido no processo {{processo}} do órgão {{orgao}}, que atende aos requisitos de enquadramento como microempresa ou empresa de pequeno porte previstos na Lei Complementar nº 123/2006. Declara também que os valores dos contratos que celebrou com a Administração Pública no ano-calendário da licitação, somados, não superam o limite de receita bruta para empresa de pequeno porte, observados os §§ 2º e 3º do art. 4º da Lei nº 14.133/2021. A aplicação dos benefícios dos arts. 42 a 49 da Lei Complementar nº 123/2006 está sujeita às condições legais e do edital.',
  },
  {
    id: 'trabalho-degradante-forcado', nome: 'Declaração sobre trabalho degradante ou forçado', categoria: 'declaracao', condicional: true,
    quandoUsar: 'Use quando o edital solicitar e depois de verificar a cadeia produtiva. Se o edital exigir a declaração no portal, o PDF não substitui esse preenchimento.',
    texto: 'A empresa {{razao_social}}, inscrita no CNPJ sob o nº {{cnpj}}, por intermédio de {{representante}}, declara, para o processo {{processo}} do órgão {{orgao}}, que não há trabalhadores submetidos a trabalho degradante ou forçado em sua cadeia produtiva, em observância aos fundamentos e direitos previstos no art. 1º, III e IV, e no art. 5º, III, da Constituição Federal.',
  },
  {
    id: 'conhecimento-condicoes-locais', nome: 'Declaração de conhecimento das condições locais', categoria: 'declaracao', condicional: true,
    quandoUsar: 'Use em obra ou serviço quando o edital prever a declaração em substituição à vistoria. No campo de representante desta minuta, informe o responsável técnico que conhece as condições locais e que assinará o documento.',
    texto: '{{representante}}, na qualidade de responsável técnico da empresa {{razao_social}}, inscrita no CNPJ sob o nº {{cnpj}}, declara, para o processo {{processo}} do órgão {{orgao}}, ter pleno conhecimento do local de execução e das condições e peculiaridades da contratação relevantes à realização do objeto. A declaração é prestada nos termos do edital e do art. 63, §§ 2º e 3º, da Lei nº 14.133/2021.',
  },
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
