import { calcularMemoriaBdi, type ComponentesBdi } from './memoriaBdi'
import { itemAdotavel, type ItemReferenciaArquivo, type ReferenciaEngenhariaArquivo } from './referenciasEngenhariaArquivo'

export type ProcedenciaOrcamento = {
  fonte:'PRÓPRIA'; uf:string; competencia:string; regime:string; arquivo:string;
  codigo:string; descricao:string; unidade:string; categoria:string; custoDecimal:string
}
export const LIMITE_ITENS_ORCAMENTO=60

export type LinhaOrcamento = {
  id: number
  codigo: string
  descricao: string
  unidade: string
  quantidade: string
  materiais: string
  maoObra: string
  equipamentos: string
  outros: string
  mes: string
  /** Vazio usa a taxa geral; zero explícito isenta só esta linha. */
  bdiProprio?: string
  procedencia?: ProcedenciaOrcamento
}

const custos = ['materiais', 'maoObra', 'equipamentos', 'outros'] as const
export const formatarMoeda = (n: number) => new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'}).format(n)
export const formatarPercentual = (n: number) => (n * 100).toLocaleString('pt-BR', {maximumFractionDigits: 2}) + '%'
export const arredondar = (n: number, casas = 2) => Math.round(n * 10 ** casas + Math.abs(n * 10 ** casas) * Number.EPSILON) / 10 ** casas

export function decimal(valor: string) {
  const s = valor.trim()
  if (!/^\d+(?:[,.]\d{1,4})?$/.test(s)) return null
  const n = Number(s.replace(',', '.'))
  return n <= 1_000_000 ? n : null
}

/** Aceita custo colado em pt-BR, sem mudar a interpretação decimal dos outros campos. */
export function decimalCusto(valor: string) {
  const s = valor.trim().replace(/^R\$\s*/, '')
  const normal = /^\d{1,3}(?:\.\d{3})+,\d{1,4}$/.test(s) ? s.replace(/\./g, '') : s
  return decimal(normal)
}

export function novaLinha(id: number): LinhaOrcamento {
  return {id, codigo: '', descricao: '', unidade: '', quantidade: '', materiais: '', maoObra: '', equipamentos: '', outros: '', mes: '1'}
}

export function incluirComposicaoPropria(linhas: LinhaOrcamento[], id:number, item:ItemReferenciaArquivo, lote:Omit<ReferenciaEngenhariaArquivo,'itens'>) {
  if (linhas.length>=LIMITE_ITENS_ORCAMENTO || lote.fonte!=='PRÓPRIA' || !itemAdotavel(lote,item) || item.custoDecimal===null) return linhas
  const base=novaLinha(id)
  // Só descarta o placeholder vazio e inalterado; nenhuma linha preenchida é substituída.
  const pristine=linhas.length===1 && JSON.stringify(linhas[0])===JSON.stringify(novaLinha(linhas[0].id))
  const {codigo,descricao,unidade,categoria,custoDecimal}=item
  const procedencia:ProcedenciaOrcamento={fonte:lote.fonte,uf:lote.uf,competencia:lote.competencia,regime:lote.regime,arquivo:lote.revisao,codigo,descricao,unidade,categoria,custoDecimal}
  return [...(pristine?[]:linhas),{...base,codigo,descricao,unidade,outros:custoDecimal,procedencia}]
}
export const nomeRegimeReferencia=(r:string)=>r==='com_desoneracao'?'Com desoneração':r==='sem_desoneracao'?'Sem desoneração':'Não identificado'
export const situacaoCustoReferencia=(l:Pick<LinhaOrcamento,'procedencia'> & {materiais:number;maoObra:number;equipamentos:number;outros:number})=>
  l.procedencia && (l.materiais!==0||l.maoObra!==0||l.equipamentos!==0||l.outros!==Number(l.procedencia.custoDecimal))?'Personalizado pelo usuário':'Sem alteração no custo importado'

export function calcularOrcamento(itens: LinhaOrcamento[], percentualBdi: string | ComponentesBdi, {aplicarBdi=true}: {aplicarBdi?:boolean}={}) {
  const erros: string[] = []
  const porComponente = aplicarBdi && typeof percentualBdi !== 'string'
  const calculo = aplicarBdi && typeof percentualBdi !== 'string' ? calcularMemoriaBdi(percentualBdi) : null
  const percentual = typeof percentualBdi === 'string' ? decimal(percentualBdi) : null
  const bdi = aplicarBdi ? calculo?.memoria?.bdi ?? (percentual ?? 0) / 100 : 0
  if (calculo?.erro) erros.push(calculo.erro)
  if (aplicarBdi && !porComponente && (percentual === null || percentual > 1000)) erros.push('Informe um BDI entre 0% e 1.000%, ou selecione sem BDI.')
  const linhas = itens.flatMap((item, indice) => {
    const qtd = decimal(item.quantidade)
    const valores = custos.map((key) => item[key].trim() ? decimalCusto(item[key]) : 0)
    const mes = decimal(item.mes)
    if (!item.descricao.trim() || !item.unidade.trim() || qtd === null || qtd <= 0 ||
        !custos.some((key) => item[key].trim()) || valores.some((valor) => valor === null) ||
        mes === null || !Number.isInteger(mes) || mes < 1 || mes > 60) {
      erros.push(`Linha ${indice + 1}: preencha serviço, unidade, quantidade, ao menos um custo e a etapa de 1 a 60.`)
      return []
    }
    const entradaBdi = item.bdiProprio?.trim() ?? ''
    const taxaInformada = entradaBdi ? decimal(entradaBdi) : null
    const bdiProprioFracao = taxaInformada !== null && taxaInformada <= 1000 ? taxaInformada/100 : null
    if (aplicarBdi && entradaBdi && bdiProprioFracao === null) {
      erros.push(`Linha ${indice + 1}: informe BDI do item entre 0% e 1.000%, ou deixe em branco para usar o geral.`)
      return []
    }
    const bdiEfetivo = aplicarBdi ? bdiProprioFracao ?? bdi : 0
    const [materiais, maoObra, equipamentos, outros] = valores as number[]
    const unitario = arredondar(materiais + maoObra + equipamentos + outros, 4)
    const direto = arredondar(qtd * unitario)
    const total = arredondar(qtd * unitario * (1 + bdiEfetivo))
    if (total > 1_000_000_000) { erros.push(`Linha ${indice + 1}: valor acima do limite do orçamento.`); return [] }
    return [{...item, descricao:item.descricao.trim(), unidade:item.unidade.trim(), qtd, materiais, maoObra, equipamentos, outros, mes, unitario, direto, total, bdiProprioFracao, bdiEfetivo}]
  })
  const direto = arredondar(linhas.reduce((s, x) => s + x.direto, 0))
  const total = arredondar(linhas.reduce((s, x) => s + x.total, 0))
  if (!itens.length) erros.push('Inclua pelo menos uma linha.')
  const porServico = new Map<string, typeof linhas[number]>()
  for (const linha of linhas) {
    const chave = JSON.stringify([linha.codigo.trim().toLowerCase(), linha.descricao.toLowerCase(), linha.unidade.toLowerCase()])
    const anterior = porServico.get(chave)
    porServico.set(chave, anterior ? {...anterior, total: arredondar(anterior.total + linha.total)} : linha)
  }
  let acumulado = 0
  const abc = [...porServico.values()].sort((a,b) => b.total - a.total || a.id-b.id).map((linha) => {
    const precedente = total ? acumulado / total : 0
    acumulado = arredondar(acumulado + linha.total)
    const faixa = total ? precedente < .8 ? 'A' : precedente < .95 ? 'B' : 'C' : '—'
    return {...linha, faixa, participacao: total ? linha.total / total : 0, acumulado: total ? acumulado / total : 0}
  })
  let saldo = 0
  const cronograma = Array.from({length:Math.max(0, ...linhas.map(x => x.mes))}, (_,i) => {
    const mes = i + 1
    const servicos = linhas.filter(x => x.mes === mes)
    const valor = arredondar(servicos.reduce((s,x) => s + x.total,0))
    saldo = arredondar(saldo + valor)
    return {mes, servicos, valor, acumulado:saldo, participacao:total ? valor / total : 0}
  })
  return {linhas, erros, abc, cronograma, direto, total, bdi, aplicarBdi, bdiDiferenciado:aplicarBdi && linhas.some(x=>x.bdiEfetivo!==bdi), memoriaBdi:calculo?.memoria, acrescimo:arredondar(total-direto)}
}

export type OrcamentoCalculado = ReturnType<typeof calcularOrcamento>
export type ReferenciaOrcamento = { fonte:'SINAPI'|'SICRO'; uf:string; competencia:string; regime:'com_desoneracao'|'sem_desoneracao'; revisao:string; codigo:string; custo:number|null }
