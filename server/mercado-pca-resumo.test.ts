import { describe, expect, it } from 'vitest'
import { buscarIndicePca, prepararIndicePca, resumirItensPcaOrgao } from './mercado-pca-produto.js'

describe('resumo de itens planejados por órgão', () => {
  it('resume todos os itens filtrados antes do limite da lista, sem somar outro órgão ou item passado', () => {
    const base={id:'42498733000148/2027/1/1', descricao:'Papel A4', orgao:'Município do Rio de Janeiro', uf:'RJ', esfera:'M', categoria:'Material', dataDesejada:'2027-02-02', valorEstimado:0.1}
    const itens=[
      ...Array.from({length:13},(_, j)=>({...base,id:`42498733000148/2027/1/${j+1}`})),
      {...base,id:'42498733000148/2027/1/14',dataDesejada:null,valorEstimado:null},
      {...base,id:'42498733000148/2027/1/15',dataDesejada:'2027-01-15',valorEstimado:.2},
      {...base,id:'42498733000148/2027/1/16',dataDesejada:'2026-11-28',valorEstimado:99},
      {...base,id:'42498733000148/2027/1/17',descricao:'Caneta',valorEstimado:99},
      {...base,id:'10000000000000/2027/1/1',orgao:'Outro órgão',valorEstimado:99},
      {...base,id:'42498733000148/2027/2/1',uf:'SP',valorEstimado:99},
    ]
    const index=prepararIndicePca({versao:1,fonte:'PNCP/PCA',escopo:'parcial',dataColeta:'2026-12-01',itens})
    const result=buscarIndicePca(index,{ano:2027,termo:'papel',uf:'RJ',nomeOrgao:'Prefeitura Rio de Janeiro'},'2026-12-02')
    expect(result.orgaos).toHaveLength(1)
    const org=result.orgaos[0]
    expect(org).toMatchObject({encontrados:15,itensLimitados:true,resumo:{semData:1,comValor:14,valorEstimado:1.5,
      porMes:[{id:'2027-01',itens:1},{id:'2027-02',itens:13}],porCategoria:[{id:'material',nome:'Material',itens:15}],
    }})
    expect(org.itens).toHaveLength(12)
  })

  it('distingue ausência de valor/data de zero e conserva a soma de categorias mesmo agrupando as menores',()=>{
    const cat=['Serviço', 'SERVICO', 'Material', 'Obra', 'Locação', 'Outro tipo', 'Bem', null]
    const r=resumirItensPcaOrgao(cat.map(categoria=>({categoria,dataDesejada:null,valorEstimado:null})))
    expect(r).toMatchObject({comValor:0,valorEstimado:null,semData:8,porMes:[]})
    expect(r.porCategoria).toHaveLength(6)
    expect(r.porCategoria[0]).toMatchObject({id:'servico',itens:2})
    expect(r.porCategoria.at(-1)).toMatchObject({id:'_outras',itens:2})
    expect(r.porCategoria.reduce((total,c)=>total+c.itens,0)).toBe(8)
  })
})
