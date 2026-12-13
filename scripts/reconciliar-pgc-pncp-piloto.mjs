import { open, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { prepararIndicePca } from '../server/mercado-pca-produto.js'
const LIMITE_BYTES=12*1024*1024
const itemId=x=>/^(\d{14})\/(20[2-9]\d)\/([1-9]\d{0,11})\/([1-9]\d{0,11})$/.exec(x)
const chave=(cnpj,ano,unidade,num,cat)=>[cnpj,ano,unidade,num,cat].join('/')
const normal=v=>typeof v==='string'?v.normalize('NFD').replace(/\p{M}/gu,'').replace(/\s+/g,' ').trim().toLowerCase():''
const textoIgual=(a,b)=>normal(a)===normal(b)
const codigoUasg = v => typeof v === 'string' && /^\d{1,8}$/.test(v) && Number(v)>0 ? String(Number(v)) : null

export function reconciliarPgcPca(arquivoPca, pgc) {
  if (!prepararIndicePca(arquivoPca) || !Array.isArray(arquivoPca.planos) ||
    pgc?.versao!==1 || pgc.fonte!=='Compras.gov.br/PGC' || pgc.escopo!=='sementes-nao-verificadas-no-PNCP' ||
    !Number.isInteger(pgc.ano)||pgc.ano<2020||pgc.ano>2099||!['M','S'].includes(pgc.tipo)||
    !Number.isInteger(pgc.classe)||pgc.classe<1||
    !Number.isInteger(pgc.lidas)||pgc.lidas<1||pgc.lidas>20||
    !Array.isArray(pgc.sementes)||pgc.sementes.length>pgc.lidas||
    (pgc.codigoItemExato!=null&&!/^\d{1,12}$/.test(pgc.codigoItemExato))) throw new Error('Contrato incompatível.')
  const planosPca=new Map(arquivoPca.planos.map(p=>[p.id,p]))
  const porChave=new Map()
  for (const i of arquivoPca.itens) {
    const id=itemId(i.id)
    if (!id||Number(id[2])!==pgc.ano) continue
    const codigo=codigoUasg(planosPca.get(id.slice(1,4).join('/'))?.codigoUnidade)
    if (!codigo||!i.uf||typeof i.codigoItem!=='string'||!i.codigoItem.trim()) continue
    const k=chave(id[1],pgc.ano,codigo,id[4],i.codigoItem.trim())
    const anteriores=porChave.get(k)??[]
    anteriores.push(i)
    porChave.set(k,anteriores)
  }
  const confirmados=new Map()
  let analisados=0,ambiguos=0,divergentes=0,descricaoFormatadaDiferente=0
  for(const s of pgc.sementes){
    if(!/^\d{14}$/.test(s?.cnpj??'')||s.ano!==pgc.ano||!Array.isArray(s.candidatos)) throw new Error('Semente inválida.')
    for (const c of s.candidatos) {
      if(++analisados>pgc.lidas) throw new Error('Sementes acima da cobertura declarada.')
      const unidade=codigoUasg(c?.codigoUnidade)
      if(!unidade||!Number.isSafeInteger(c.numeroItem)||c.numeroItem<1||typeof c.codigoCatalogo!=='string'||
        !/^\d{1,12}$/.test(c.codigoCatalogo)||(pgc.codigoItemExato!=null&&c.codigoCatalogo!==pgc.codigoItemExato)||typeof c.descricao!=='string'||!c.descricao.trim()||c.descricao.length>2048) {
        throw new Error('Vínculo de item mal formado.')
      }
      const resultados=porChave.get(chave(s.cnpj,pgc.ano,unidade,c.numeroItem,c.codigoCatalogo))??[]
      if(resultados.length!==1) {ambiguos+=resultados.length>1?1:0;continue}
      const i=resultados[0]
      // Identidade já exige CNPJ/ano/código da unidade/item PNCP e código de catálogo exactos.
      // Exige ainda a mesma classe/grupo e categoria no CSV oficial; a descrição do PNCP prevalece.
      // Os formatos de descrição das fontes divergem (acentos, campo substantivo e ordem das características).
      if (String(i.codigoClasse??'').trim()!==String(pgc.classe) || normal(i.categoria)!==(pgc.tipo==='M'?'material':'servico')) {divergentes++;continue}
      if (!textoIgual(i.descricao,c.descricao)) descricaoFormatadaDiferente++
      confirmados.set(i.id,i)
    }
  }
  const itens=[...confirmados.values()]
  const ids=new Set(itens.map(i=>i.id.split('/').slice(0,3).join('/')))
  return {versao:1, fonte:'PNCP/PCA', escopo:'parcial', escopoBusca:'comprasgov-categoria-confirmada',
    dataColeta:arquivoPca.dataColeta, ano:pgc.ano, tipo:pgc.tipo, classe:pgc.classe, verificados:itens.length,
    candidatosLidos:pgc.lidas,analisados,ambiguos,divergentes,descricaoFormatadaDiferente,
    totalRegistrosFontePgc:pgc.totalRegistrosFonte, codigoItemExato:pgc.codigoItemExato??null,
    particaoPgcCompleta:pgc.particaoPgcCompleta===true, casosAindaSemConfirmacao:analisados-itens.length, planos:arquivoPca.planos.filter(p=>ids.has(p.id)),itens}
}
async function ler(path) {
  const f=await open(path,'r')
  try{
    const s=await f.stat()
    if(!s.isFile()||!s.size||s.size>LIMITE_BYTES)throw new Error('Arquivo local fora do orçamento.')
    const b=await f.readFile()
    if(b.length!==s.size)throw new Error('Arquivo mudou durante a leitura.')
    return JSON.parse(b.toString('utf8'))
  }finally{await f.close()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [, , arquivoPca, pgc, destino]=process.argv
  if(!arquivoPca||!pgc||!destino)throw new Error('Uso: INDICE_CSV SEMENTES_PGC SAIDA')
  const r=reconciliarPgcPca(await ler(arquivoPca),await ler(pgc))
  await writeFile(destino,JSON.stringify(r),{flag:'wx'})
  console.log(JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k])=>!['itens','planos'].includes(k)))))
}
