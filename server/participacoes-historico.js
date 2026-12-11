import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { gunzip as descompactar } from 'node:zlib'

const gunzip=promisify(descompactar)
const raiz=resolve(process.cwd(),'server/dados-empresas-historico')
const ISO=/^20\d\d-\d\d-\d\d$/
const dataValida = d => typeof d==='string' && ISO.test(d) && Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0,10)===d
export function cnpjHistoricoValido(cnpj) {
  if (typeof cnpj!=='string' || !/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false
  const dv=pesos=>{
    const r=pesos.reduce((n,p,i)=>n+p*Number(cnpj[i]),0)%11
    return r<2?0:11-r
  }
  return +cnpj[12]===dv([5,4,3,2,9,8,7,6,5,4,3,2]) && +cnpj[13]===dv([6,5,4,3,2,9,8,7,6,5,4,3,2])
}
const uteis=(n)=>Number.isSafeInteger(n) && n>=0 && n<=1_000_000
function coberturaValida(m) {
  return typeof m?.mes==='string' && dataValida(m.de) && dataValida(m.ate) && m.de<=m.ate &&
    m.de.startsWith(m.mes+'-') && m.ate.startsWith(m.mes+'-')
}
const esquemaInvalido=()=>Object.assign(new Error('Histórico de participações indisponível no momento.'),{status:503})

let coberturaCache
async function lerCobertura() {
  const r = await readFile(resolve(raiz,'cobertura.json'))
  if (r.byteLength>16_384) throw esquemaInvalido()
  const v = JSON.parse(r.toString('utf8'))
  if (v.v!==1 || !Array.isArray(v.cobertura) || !v.cobertura.length || v.cobertura.length>120 ||
      !v.cobertura.every(coberturaValida) || new Set(v.cobertura.map(m=>m.mes)).size!==v.cobertura.length) throw esquemaInvalido()
  return v.cobertura.sort((a,b)=>a.mes.localeCompare(b.mes))
}
export async function consultarHistoricoEmpresa(cnpj,de,ate) {
  if (!cnpjHistoricoValido(cnpj) || !dataValida(de) || !dataValida(ate) || de>ate) {
    throw Object.assign(new Error('Informe um CNPJ válido e um período correto.'),{status:400})
  }
  try {
    const cobertura = await (coberturaCache ??= lerCobertura().catch(err=>{coberturaCache=undefined;throw err}))
    const meses=cobertura.filter(m=>m.de<=ate && m.ate>=de).map(m=>({
      mes:m.mes, de:de>m.de?de:m.de, ate:ate<m.ate?ate:m.ate,
    }))
    const alcance={de:cobertura[0].de,ate:cobertura.at(-1).ate}
    const saida={cnpj,de,ate,alcance,meses,estado:'fora_cobertura',contagens:null}
    if (!meses.length) return saida
    const chave=createHash('sha256').update(cnpj).digest('hex').slice(0,2)
    const compactado=await readFile(resolve(raiz,chave+'.json.gz'))
    if (compactado.byteLength>64*1024) throw esquemaInvalido()
    const d=JSON.parse((await gunzip(compactado,{maxOutputLength:256*1024})).toString('utf8'))
    const dias=Object.hasOwn(d,cnpj)?d[cnpj]:[]
    if (!Array.isArray(dias) || dias.length>4000) throw esquemaInvalido()
    const vistos=new Set(), somas=Array(7).fill(0)
    for (const t of dias) {
      if (!Array.isArray(t) || t.length!==8 || !dataValida(t[0]) || vistos.has(t[0]) ||
          !cobertura.some(m=>m.de<=t[0] && t[0]<=m.ate) || !t.slice(1).every(uteis) ||
          t[2]>t[1] || t[4]+t[5]+t[6]!==t[3]) throw esquemaInvalido()
      vistos.add(t[0])
      if (de<=t[0] && t[0]<=ate) for (let i=1;i<t.length;i++) somas[i-1]+=t[i]
    }
    if (!somas[0]) return {...saida,estado:'sem_registros'}
    const [compras,comprasMarcadasVencedor,itens,itensMarcadosVencedor,itensNaoMarcadosVencedor,itensConflitantes,semItem]=somas
    return {...saida,estado:'identificadas',contagens:{compras,comprasMarcadasVencedor,itens,itensMarcadosVencedor,itensNaoMarcadosVencedor,itensConflitantes,semItem}}
  } catch { throw esquemaInvalido() }
}
