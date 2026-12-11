import { open, writeFile } from 'node:fs/promises'
import { extrairSementesPgc } from './preparar-sementes-pgc-pca.mjs'
const [, , ano, tipo, classe, codigoItem, destino, ...fontes]=process.argv
if(!destino||!fontes.length||fontes.length>3) throw new Error('Uso: ANO TIPO CLASSE CÓDIGO_EXATO SAIDA PAGINA_1 [PAGINA_2] [PAGINA_3]')
const maxBytes=2*1024*1024
async function ler(path) {
  const f=await open(path,'r')
  try {
    const st=await f.stat()
    if (!st.isFile()||!st.size||st.size>maxBytes) throw new Error('Arquivo fora do limite.')
    const b=Buffer.alloc(st.size+1)
    const {bytesRead}=await f.read(b,0,b.length,0)
    if(bytesRead!==st.size)throw new Error('Leitura local incompleta.')
    return JSON.parse(b.subarray(0,bytesRead).toString('utf8'))
  } finally {await f.close()}
}
const paginas=await Promise.all(fontes.map(ler))
const achados=extrairSementesPgc({ano:Number(ano),tipo,classe:Number(classe),codigoItem,paginas,tamanhoPagina:500})
await writeFile(destino,JSON.stringify(achados),{flag:'wx'})
console.log(JSON.stringify({linhasDaParticao:achados.linhasDaParticao,lidasExatas:achados.lidas,duplicadas:achados.duplicadas,
  sementes:achados.sementes.length,particaoPgcCompleta:achados.particaoPgcCompleta}))
