import fontes from '@/data/mercado-panorama-indicadores.json'
import { ESFERA_NOME, PODER_NOME } from './mercado'

const eixos = ['esfera', 'poder', 'modalidade'] as const
type Eixo = typeof eixos[number]
type Parte = {id:string;valor:string}
const dimensoesAdicionais = ['catalogo', 'empresas', 'marcas'] as const
type DimensaoAdicional = typeof dimensoesAdicionais[number]
interface Linha {
  day:string;uf:string;compras:number[];orgaos:number[];eixos:Record<Eixo,Parte[]>
  catalogo?: number[]; empresas?: number[]; marcas?: number[]
}
export interface IndicadoresPanorama {
  compras:number; orgaos:number; dias:number; ufs:number;
  catalogo:number | null; empresas:number | null; marcas:number | null;
  orgaosPorUf: { uf:string; orgaos:number }[];
  partes:Record<Eixo,{rotulo:string;valor:number}[]>
}

const rotulo = (eixo: Eixo, id: string) => {
  if (!id) return 'Não identificado'
  if (eixo === 'esfera') return id === 'D' ? 'Distrital' : ESFERA_NOME[id] ?? 'Não identificado'
  if (eixo === 'poder') return PODER_NOME[id] ?? 'Não identificado'
  return id.replace(/\s*[-–]\s*/g,' ')
}

export function resumirIndicadoresPanorama(
  {de,ate,uf}: {de:string;ate:string;uf:string},
  base: {versao:number;dias:Linha[]} = fontes,
): IndicadoresPanorama | null {
  if (base.versao !== 1 || !Array.isArray(base.dias) || base.dias.length > 20000 || ate < de) return null
  const compras=new Set<number>(), orgaos=new Set<number>(), dias=new Set<string>(), ufs=new Set<string>(), chaves=new Set<string>()
  const orgaosPorUf = new Map<string,Set<number>>()
  const adicionais = { catalogo:new Set<number>(), empresas:new Set<number>(), marcas:new Set<number>() }
  const invalidas = new Set<DimensaoAdicional>()
  const somas={esfera:new Map<string,number>(),poder:new Map<string,number>(),modalidade:new Map<string,number>()}
  for (const linha of base.dias) {
    if (linha.day < de || linha.day > ate || (uf && linha.uf !== uf)) continue
    const chave=`${linha.day}/${linha.uf}`
    if (chaves.has(chave) || !linha.compras.length ||
        [...linha.compras,...linha.orgaos].some(id=>!Number.isSafeInteger(id)||id<=0)) return null
    chaves.add(chave);dias.add(linha.day);ufs.add(linha.uf)
    linha.compras.forEach(id=>compras.add(id))
    const orgaosUf = orgaosPorUf.get(linha.uf) ?? new Set<number>()
    linha.orgaos.forEach(id=>{ orgaos.add(id); orgaosUf.add(id) })
    orgaosPorUf.set(linha.uf,orgaosUf)
    for (const dim of dimensoesAdicionais) {
      const ids = linha[dim]
      if (ids === undefined) continue
      if (!Array.isArray(ids) || ids.length>100000 || ids.some(id=>!Number.isSafeInteger(id)||id<=0)) {
        invalidas.add(dim)
        continue
      }
      ids.forEach(id=>adicionais[dim].add(id))
    }
    for (const eixo of eixos) for (const parte of linha.eixos[eixo]) {
      if (!/^\d+(\.\d{1,8})?$/.test(parte.valor) || parte.id.length>100 || !Number.isFinite(Number(parte.valor))) return null
      const classe=rotulo(eixo,parte.id)
      somas[eixo].set(classe,(somas[eixo].get(classe)??0)+Number(parte.valor))
    }
  }
  if (!chaves.size) return null
  function preparar(somas:Map<string,number>) {
    const lista = [...somas].filter(([,valor])=>valor>0).map(([rotulo,valor])=>({rotulo,valor})).sort((a,b)=>b.valor-a.valor||a.rotulo.localeCompare(b.rotulo))
    return lista.length <= 6 ? lista : [...lista.slice(0,5),{rotulo:'Demais valores',valor:lista.slice(5).reduce((s,d)=>s+d.valor,0)}]
  }
  const totalDimensao = (dim:DimensaoAdicional) => invalidas.has(dim) ? null : adicionais[dim].size || null
  return {compras:compras.size,orgaos:orgaos.size,dias:dias.size,ufs:ufs.size,
    orgaosPorUf:[...orgaosPorUf].map(([uf,ids])=>({uf,orgaos:ids.size})).sort((a,b)=>b.orgaos-a.orgaos||a.uf.localeCompare(b.uf)),
    catalogo:totalDimensao('catalogo'),empresas:totalDimensao('empresas'),marcas:totalDimensao('marcas'),
    partes:{esfera:preparar(somas.esfera),poder:preparar(somas.poder),modalidade:preparar(somas.modalidade)}}
}
