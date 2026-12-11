import { expect, test, vi } from 'vitest'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { buscarIndicePca, combinarIndicePcaAno, prepararIndicePca } from './mercado-pca-produto.js'
import { criarHandlerPca } from './mercado-pca.js'

const org='c5659ad9-bc73-4409-9d3c-7819fdee780a'
const base={versao:1,fonte:'PNCP/PCA',escopo:'parcial',dataColeta:'2026-12-10'}
const dia='2026-12-10'
const item=(cnpj:string,ano:number,n:number,uf:string|null='RJ')=>({id:`${cnpj}/${ano}/1/${n}`,orgao:`Órgão ${cnpj}`,uf,esfera:'M',descricao:'Serviço de limpeza predial',dataDesejada:`${ano}-01-01`,valorEstimado:100,categoria:'Serviço'})
const rj=item('42498733000148',2024,1), sp=item('46523239000147',2024,1,'SP'), sem=item('38178825000173',2024,1,null)
const filtros={ano:2024,termo:'limpeza',uf:'',esfera:'',nomeOrgao:'',pagina:1}
const preparar=(itens: ReturnType<typeof item>[], more={})=>prepararIndicePca({...base,itens,...more})

test('slice anual mantém registros antigos pesquisáveis e elimina duplicação sem cruzar anos',()=>{
  const pronto=combinarIndicePcaAno(preparar([rj,item('42498733000148',2027,1)]),preparar([rj,sp,sem]),2024,dia)
  const resultado=buscarIndicePca(pronto,filtros,dia)
  expect(resultado.panorama).toMatchObject({itens:3,orgaos:3,semUf:1,valorEstimado:300,comValor:3,porMes:[{id:'2024-01',itens:3}],porUf:[{id:'RJ',itens:1},{id:'SP',itens:1}]})
  expect(buscarIndicePca(pronto,{...filtros,uf:'RJ'},dia).panorama).toMatchObject({itens:1,orgaos:1,valorEstimado:100,porUf:[{id:'RJ',itens:1}]})
  expect(buscarIndicePca(pronto,{...filtros,ano:2027},dia)).toMatchObject({estado:'indisponivel'})
  expect(combinarIndicePcaAno(null,preparar([rj],{dataColeta:'2026-12-11'}),2024,dia)).toBeNull()
})
test('panorama usa todo o recorte, não só os órgãos da página',()=>{
  const all=Array.from({length:12},(_,n)=>item(String(10000000000000+n),2024,1))
  const r=buscarIndicePca(preparar(all),filtros,dia)
  expect(r.orgaos).toHaveLength(10)
  expect(r.panorama).toMatchObject({itens:12,orgaos:12})
  expect(buscarIndicePca(preparar(all),{...filtros,pagina:2},dia).panorama).toEqual(r.panorama)
})
test('rota autenticada encontra o lote anual, inclusive com órgão selecionado e sem chamar o PNCP',async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),'pca-ano-'))
  await writeFile(resolve(dir,'ano-2024.json'),JSON.stringify({...base,itens:[rj]}))
  const fetcher=vi.fn()
  const h=criarHandlerPca({env:{SUPABASE_URL:'http://localhost',SUPABASE_ANON_KEY:'teste',PCA_BUSCA_PRODUTO_PILOTO:'1',PCA_ANOS_DIR:dir},fetcher,validar:async()=> 'teste',autorizar:async()=>true,instante:()=>new Date('2026-12-10T16:00:00Z')})
  const reply={status:vi.fn().mockReturnThis(),json:vi.fn(),setHeader:vi.fn()}
  await h({method:'GET',headers:{authorization:'Bearer token'},query:{org,ano:'2024',modo:'produto',termo:'limpeza',orgaoSelecionado:'42498733000148'}},reply)
  expect(reply.json).toHaveBeenCalledWith(expect.objectContaining({estado:'parcial',panorama:expect.objectContaining({itens:1})}))
  expect(fetcher).not.toHaveBeenCalled()
})
