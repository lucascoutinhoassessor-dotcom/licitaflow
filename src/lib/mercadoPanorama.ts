import base from '@/data/mercado-panorama-amostra.json'

export type LinhaMapaAmostra = { uf:string; valor:number; itens:number }
export type MesMapaAmostra = { mes: string; valor: number; itens: number; dias: number }
export interface PanoramaAmostra {
  porUf: LinhaMapaAmostra[]; porMes: MesMapaAmostra[]; valor:number; itens:number; de:string | null; ate:string | null
}
const vazio = (): PanoramaAmostra => ({porUf:[],porMes:[],valor:0,itens:0,de:null,ate:null})
const UFS = new Set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' '))
function dataCivil(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const n = new Date(v+'T00:00:00Z')
  return Number.isFinite(+n) && n.toISOString().slice(0,10) === v
}
export function resumirPanoramaAmostra(
  { de, ate, uf }: { de: string; ate: string; uf?: string },
  dados: { versao:number; escopo:string; dias: readonly { day:string; uf:string; amount:string; outcomes:number }[] } = base,
): PanoramaAmostra {
  if (!dataCivil(de) || !dataCivil(ate) || ate < de || dados.versao !== 1 || dados.escopo !== 'parcial' || dados.dias.length > 20000) return vazio()
  const valores = new Map<string,LinhaMapaAmostra>()
  const dias = new Set<string>(), chaves = new Set<string>()
  const mensal = new Map<string, { valor: number; itens: number; dias: Set<string> }>()
  for (const d of dados.dias) {
    if (!dataCivil(d.day) || d.day < de || d.day > ate || (uf && d.uf !== uf)) continue
    const valor = Number(d.amount), chave = `${d.day}/${d.uf}`
    if (chaves.has(chave) || !UFS.has(d.uf) || !/^\d+(\.\d{1,8})?$/.test(d.amount) || !Number.isFinite(valor) ||
        !Number.isSafeInteger(d.outcomes) || d.outcomes <= 0) return vazio()
    chaves.add(chave); dias.add(d.day)
    const linha = valores.get(d.uf) ?? { uf:d.uf, valor:0, itens:0 }
    linha.valor+=valor; linha.itens+=d.outcomes; valores.set(d.uf,linha)
    const mes = d.day.slice(0, 7)
    const resumo = mensal.get(mes) ?? { valor: 0, itens: 0, dias: new Set<string>() }
    resumo.valor += valor; resumo.itens += d.outcomes; resumo.dias.add(d.day); mensal.set(mes, resumo)
  }
  const porUf = [...valores.values()].sort((a,b) => b.valor-a.valor || a.uf.localeCompare(b.uf))
  const datas = [...dias].sort()
  const porMes = [...mensal.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([mes, m]) => ({ mes, valor: m.valor, itens: m.itens, dias: m.dias.size }))
  return { porUf, porMes, valor:porUf.reduce((s,u)=>s+u.valor,0), itens:porUf.reduce((s,u)=>s+u.itens,0), de:datas[0] ?? null, ate:datas[datas.length - 1] ?? null }
}
