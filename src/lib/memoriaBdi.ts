export const REFERENCIA_BDI = 'https://www.caixa.gov.br/Downloads/guia_caixa_operacoes_de_governo_volumeI/FT-02-03-AtendSuspensivaEngenharia-rev_02.pdf#page=15'
export const FORMULA_BDI = '[(1 + AC + S + R + G) × (1 + DF) × (1 + L) / (1 − I)] − 1'
export const CAMPOS_BDI = [
  ['ac', 'AC', 'Administração central'],
  ['s', 'S', 'Seguros'],
  ['r', 'R', 'Riscos'],
  ['g', 'G', 'Garantias'],
  ['df', 'DF', 'Despesas financeiras'],
  ['l', 'L', 'Lucro'],
  ['i', 'I', 'Tributos sobre a receita (total aplicável)'],
] as const

export type ComponentesBdi = Record<typeof CAMPOS_BDI[number][0], string>
export type MemoriaBdi = { taxas: Record<keyof ComponentesBdi, number>; bdi: number }
export const componentesBdiVazios = (): ComponentesBdi => ({ac:'',s:'',r:'',g:'',df:'',l:'',i:''})

export function calcularMemoriaBdi(dados: ComponentesBdi): {memoria?: MemoriaBdi; erro?: string} {
  const taxas = {} as MemoriaBdi['taxas']
  for (const [key,sigla] of CAMPOS_BDI) {
    const valor = dados[key].trim()
    if (!/^\d{1,6}(?:[,.]\d{1,4})?$/.test(valor)) return {erro: `Informe ${sigla} em percentual. Use 0 quando não se aplicar.`}
    taxas[key] = Number(valor.replace(',', '.')) / 100
  }
  const {ac,s,r,g,df,l,i} = taxas
  if (i >= 1) return {erro:'Os tributos sobre a receita precisam totalizar menos de 100%.'}
  const bdi = (1+ac+s+r+g)*(1+df)*(1+l)/(1-i)-1
  if (bdi > 10 || !Number.isFinite(bdi)) return {erro:'O BDI calculado excede o limite de 1.000% do orçamento. Revise os componentes.'}
  return {memoria:{taxas,bdi}}
}

export const formatarTaxaBdi = (n: number) => (n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 4 })+'%'
