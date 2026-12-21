import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { buscarIndicePca, prepararIndicePca } from './mercado-pca-produto.js'
import { consultarCategoriaPca } from './pca-categorias-piloto.js'
import { extrairSementesPgc } from '../scripts/preparar-sementes-pgc-pca.mjs'
import { reconciliarPgcPca } from '../scripts/reconciliar-pgc-pncp-piloto.mjs'
const pgcRow={orgao:'76105675000167',anoPcaProjetoCompra:2027,tipoItem:'S',codigoGrupoServico:931,codigoUasg:'987769',
  numeroItemPncp:4339,codigoItemCatalogo:'6165',descricaoItemCatalogo:'CONSULTA MEDICA - PSIQUIATRIA',dataHoraPublicacaoPncp:'2026-03-17T15:26:16.318349'}
const filtros={ano:2027,termo:'psiquiatria',uf:'PR',nomeOrgao:'',esfera:'',categoria:'S931',pagina:1}
const item={id:'76105675000167/2027/1/4339',orgao:'Município de Piraquara',uf:'PR',esfera:'M',codigoItem:'6165',codigoClasse:'931',
  descricao:'CONSULTA MÉDICA - PSIQUIATRIA',categoria:'Serviço',dataDesejada:'2027-09-17',valorEstimado:186984.7}
const plano={id:'76105675000167/2027/1',orgao:item.orgao,uf:'PR',esfera:'M',codigoUnidade:'987769'}
const base={versao:1,fonte:'PNCP/PCA',escopo:'parcial',dataColeta:'2026-12-09',planos:[plano],itens:[item]}
const pagina={totalRegistros:1,totalPaginas:1,paginasRestantes:0,resultado:[pgcRow]}
const s=()=>extrairSementesPgc({ano:2027,classe:931,tipo:'S',paginas:[pagina]})
it('não confunde retorno com todos os planos e rejeita classe/ano ou paginação divergentes',()=>{
  expect(s()).toMatchObject({escopo:'sementes-nao-verificadas-no-PNCP',lidas:1,sementes:[{cnpj:pgcRow.orgao}]})
  expect(()=>extrairSementesPgc({ano:2027,classe:931,tipo:'S',paginas:[{...pagina,paginasRestantes:2}]})).toThrow('paginação')
  expect(()=>extrairSementesPgc({ano:2027,classe:932,tipo:'S',paginas:[pagina]})).toThrow('não corresponde')
})
it('reconcilia por controle e classe; preserva data, valor e descrição oficiais e rejeita unidade/classe erradas',()=>{
  const r=reconciliarPgcPca(base,s())
  expect(r).toMatchObject({verificados:1,itens:[item],escopo:'parcial',escopoBusca:'comprasgov-categoria-confirmada'})
  expect(reconciliarPgcPca({...base,itens:[{...item,codigoClasse:'000'}]},s())).toMatchObject({verificados:0,divergentes:1})
  expect(reconciliarPgcPca({...base,planos:[{...plano,codigoUnidade:'888888'}]},s())).toMatchObject({verificados:0})
})
it('fecha falhas e mantém UF obrigatória antes da página na busca da categoria',async()=>{
  const i=prepararIndicePca(reconciliarPgcPca(base,s()))
  const ler=vi.fn(async()=>i)
  const r=await consultarCategoriaPca('/tmp/pca',filtros,'2026-12-09',ler)
  expect(ler).toHaveBeenCalledWith(join('/tmp/pca','2027-S931.json'))
  expect(r).toMatchObject({estado:'parcial',fonteEscopo:'comprasgov-categoria-confirmada',orgaos:[{cnpj:item.id.split('/')[0],ufs:['PR']}]})
  expect(await consultarCategoriaPca('/tmp/pca',{...filtros,uf:'RJ'},'2026-12-09',ler)).toMatchObject({estado:'indisponivel',orgaos:[],totalPaginas:null})
  expect(await consultarCategoriaPca('/tmp/pca',{...filtros,categoria:'M7510'},'2026-12-09',ler)).toMatchObject({estado:'indisponivel'})
  expect(await consultarCategoriaPca('/tmp/pca',{...filtros,categoria:'../../estado'},'2026-12-09',ler)).toMatchObject({estado:'indisponivel'})
  expect(ler).toHaveBeenCalledTimes(3)
  expect(buscarIndicePca(i,{...filtros,termo:'pré-natal'},'2026-12-09')).toMatchObject({estado:'parcial',orgaos:[]})
})

it('extrai código exato após validar a partição, registra duplicata e não promove a cobertura',()=>{
  const alvo={...pgcRow,anoPcaProjetoCompra:2027,tipoItem:'M',codigoClasseMaterial:9310,codigoItemCatalogo:'461819',descricaoItemCatalogo:'PAPEL A4'}
  const resposta={totalRegistros:3,totalPaginas:1,paginasRestantes:0,resultado:[alvo,alvo,{...alvo,codigoItemCatalogo:'123456'}]}
  const candidatos=extrairSementesPgc({ano:2027,tipo:'M',classe:9310,codigoItem:'461819',paginas:[resposta],tamanhoPagina:500})
  expect(candidatos).toMatchObject({linhasDaParticao:3,lidas:2,duplicadas:1,foraDoCodigo:1,particaoPgcCompleta:true,escopo:'sementes-nao-verificadas-no-PNCP'})
  expect(candidatos.sementes[0].candidatos).toHaveLength(1)
  const material={...item,codigoClasse:'9310',categoria:'Material',codigoItem:'461819',descricao:'PAPEL BRANCO A4'}
  expect(reconciliarPgcPca({...base,itens:[material]},candidatos)).toMatchObject({verificados:1,escopo:'parcial',codigoItemExato:'461819',itens:[material]})
})
it('não deixa arquivo do grupo inteiro, código alternativo ou UF sem verificação entrar na busca A4',async()=>{
  const material={...item,codigoClasse:'9310',categoria:'Material',codigoItem:'461819',descricao:'PAPEL BRANCO A4'}
  const conf={...base,escopoBusca:'comprasgov-categoria-confirmada',ano:2027,tipo:'M',classe:9310,codigoItemExato:'461819',itens:[material]}
  const f={...filtros,categoria:'M9310A4',termo:''}
  const ler=async()=>prepararIndicePca(conf)
  expect(await consultarCategoriaPca('/tmp/pca',f,'2026-12-09',ler)).toMatchObject({estado:'parcial',codigoItemExato:'461819',orgaos:[{ufs:['PR']}]})
  expect(await consultarCategoriaPca('/tmp/pca',{...f,uf:'AL'},'2026-12-09',ler)).toMatchObject({estado:'indisponivel',orgaos:[],totalPaginas:null})
  expect(await consultarCategoriaPca('/tmp/pca',f,'2026-12-09',async()=>prepararIndicePca({...conf,codigoItemExato:null}))).toMatchObject({estado:'indisponivel'})
  expect(await consultarCategoriaPca('/tmp/pca',f,'2026-12-09',async()=>prepararIndicePca({...conf,itens:[{...material,codigoItem:'100'}]}))).toMatchObject({estado:'indisponivel'})
})
