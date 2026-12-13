import { join } from 'node:path'
import { buscarIndicePca, lerIndicePca } from './mercado-pca-produto.js'

const categorias=Object.freeze({'S931':{tipo:'S',classe:931},'M7510':{tipo:'M',classe:7510},'M9310A4':{tipo:'M',classe:9310,codigoItem:'461819'}})
export const categoriaPcaValida=c=>typeof c==='string'&&Object.hasOwn(categorias,c)

export async function consultarCategoriaPca(pasta, filtros, desde, ler=lerIndicePca) {
  const id=filtros.categoria
  const rotulo={fonteEscopo:'comprasgov-categoria-confirmada', categoria:id, ...(id==='M9310A4'?{codigoItemExato:'461819'}:{})}
  const indisponivel={...rotulo,...buscarIndicePca(null,filtros,desde)}
  if(typeof pasta!=='string'||!pasta||!categoriaPcaValida(id)) return indisponivel
  const indice=await ler(join(pasta,`${filtros.ano}-${id}.json`))
  const cat=categorias[id]
  if(!indice||indice.escopoBusca!=='comprasgov-categoria-confirmada'||indice.anoEscopo!==filtros.ano||
     indice.tipoEscopo!==cat.tipo||indice.classeEscopo!==cat.classe||indice.codigoItemExatoEscopo!==(cat.codigoItem??null)||
     (cat.codigoItem && indice.rows.some(({item})=>item.codigoItem!==cat.codigoItem))) return indisponivel
  return {...rotulo,...buscarIndicePca(indice,filtros,desde)}
}
