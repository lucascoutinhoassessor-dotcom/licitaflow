import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import { ESQUEMA } from './turso.js'
import { listarItensPublicadosHoje } from './itens-publicados-hoje.js'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')
const hora = new Date('2026-12-22T02:55:00.000Z')
const filtros = { agora:hora, mods:[6], portais:['comprasnet'], excluirOrgaoCaixa:true }

function banco() {
  const db = new DatabaseSync(':memory:')
  for (const sql of ESQUEMA) db.exec(sql)
  const planos: string[][] = []
  const add = (seq: number, n: number, { publicada='2026-12-22T02:00:00.000Z', portal='comprasnet', mod=6, cnpj='12345678000190', estado=1 } = {}) => {
    const controle = `${cnpj}-1-${String(seq).padStart(6,'0')}/2026`
    db.prepare(`insert into editais(controle,cnpj,ano,sequencial,modalidade,portal,uf,orgao_cnpj,orgao_nome,publicacao,
      coletado_em,compra,itens_completos,quantidade_itens) values(?,?,2026,?,?,?,'RJ',?,'Órgão de teste',?,?,'{}',?,?)`)
      .run(controle,cnpj,seq,mod,portal,cnpj,publicada,publicada,estado,estado ? n : null)
    for (let i=1;i<=n;i++) db.prepare("insert into itens(controle,numero,descricao,tipo) values(?,?,?,'M')").run(controle,i,`Item ${i} oficial`)
    return controle
  }
  const turso = { loteLeituraParcial: vi.fn(async (qs: [string, (string|number)[]][], ms: number) => {
    expect(ms).toBeLessThan(4000)
    return qs.map(([sql,args]) => {
      expect(sql).toMatch(/^select /i)
      planos.push(db.prepare('explain query plan '+sql).all(...args).map(row => String(row.detail)))
      return { linhas:db.prepare(sql).all(...args) }
    })
  }) }
  return {db,turso,add,planos}
}

describe('itens realmente publicados hoje',()=>{
  it('divide itens do mesmo edital sem duplicar, valida o recorte e usa os dois índices existentes',async()=>{
    const {db,turso,add,planos}=banco()
    const primeiro=add(1,4)
    const segundo=add(2,23,{ estado:2 })
    add(3,5,{portal:'bll'})
    add(4,1,{mod:8})
    add(5,3,{cnpj:'00360305000104'}) // Caixa rotulada como Comprasnet
    add(6,1,{portal:'caixa'})
    add(7,6,{publicada:'2026-12-21T02:59:59.999Z'})
    add(8,1,{publicada:'2026-12-22T03:00:00.000Z'})
    add(9,0,{estado:0})
    const parte1=await listarItensPublicadosHoje(turso,filtros)
    const parte2=await listarItensPublicadosHoje(turso,{...filtros,cursor:parte1.proximo})
    expect(parte1.data).toBe('2026-12-21')
    expect(parte1.itens).toHaveLength(20)
    expect(parte1.itens[0]).toMatchObject({controle:segundo,numero:23,editalHref:'/app/oportunidades/12345678000190/2026/2'})
    expect(parte2.itens).toHaveLength(7)
    expect(parte2.itens[0]).toMatchObject({controle:segundo,numero:3})
    expect(parte2.itens.at(-1)).toMatchObject({controle:primeiro,numero:1})
    expect(parte2.proximo).toBeNull()
    expect(new Set([...parte1.itens,...parte2.itens].map(x=>x.controle+':'+x.numero)).size).toBe(27)
    const agregado = db.prepare('select sum(quantidade_itens) n from editais where controle in (?,?)').get(primeiro,segundo)
    expect(agregado?.n).toBe(parte1.itens.length+parte2.itens.length)
    for(const plano of planos) {
      expect(plano.join(' ')).toMatch(/SEARCH e USING INDEX editais_publicacao/)
      expect(plano.join(' ')).toMatch(/SEARCH i USING PRIMARY KEY/)
    }
    await expect(listarItensPublicadosHoje(turso,{...filtros,mods:[8],cursor:parte1.proximo})).rejects.toThrow('O recorte mudou')
    await expect(listarItensPublicadosHoje(turso,{...filtros,agora:new Date('2026-12-22T03:00:00Z'),cursor:parte1.proximo})).rejects.toThrow('O recorte mudou')
  })

  it('não substitui erro por zero, não lê para o escopo vazio e não amplia escopo desconhecido',async()=>{
    const {turso}=banco()
    expect(await listarItensPublicadosHoje(turso,{...filtros,portais:[]})).toEqual({data:'2026-12-21',itens:[],proximo:null})
    await expect(listarItensPublicadosHoje(turso,{...filtros,portais:['desconhecido']})).rejects.toThrow('Escopo')
    await expect(listarItensPublicadosHoje(turso,{...filtros,cursor:'invalid!'})).rejects.toThrow('Cursor inválido')
    expect(turso.loteLeituraParcial).not.toHaveBeenCalled()
    const tursoErro={loteLeituraParcial:async()=>[{erro:'tempo'}]}
    await expect(listarItensPublicadosHoje(tursoErro,filtros)).rejects.toThrow('Não foi possível carregar')
  })
})
