import { describe, expect, it } from 'vitest'
import { chaveRelatorioDisputas, cnpjDoRelatorio, homologacoesRelatorio, periodoDisputasValido } from './relatorioDisputas'
import type { AnaliseEmpresa, HomologacaoEmpresa } from './analiseEmpresa'

const cnpj = '55699379000161'
const periodo = { de:'2026-01-01', ate:'2026-12-10' }
const escopo = { cnpj, periodo, modalidades:[6] }
const controle = '10544921000150-1-000009/2026'
const compra = (itens: HomologacaoEmpresa['itens'], outros: Partial<HomologacaoEmpresa> = {}): HomologacaoEmpresa => ({
  controle, numero:'90019/2026', data:periodo.ate, valor:10000, modalidade:6, itens, ...outros,
})
const resposta = (homologacoes: HomologacaoEmpresa[], outros: Partial<AnaliseEmpresa> = {}) => ({
  cnpj, ...periodo, incompleto:false, escopoModalidades:{liberadas:[6],restrito:true,parcial:false}, homologacoes, ...outros,
}) as AnaliseEmpresa
const item = (item:number, data = periodo.ate, valor:number|null=10.01) => ({item,data,valor})

describe('relatório somente para empresa e recorte ativos', () => {
  it('bloqueia organização/empresa distinta, inativa, sem cadastro ou CNPJ fictício', () => {
    const candidata = { id: '1', org_id:'org1', cnpj:'55.699.379/0001-61', ativa:true }
    expect(cnpjDoRelatorio(candidata,'org1','1')).toBe(cnpj)
    expect(cnpjDoRelatorio(candidata,'org2','1')).toBeNull()
    expect(cnpjDoRelatorio(candidata,'org1','2')).toBeNull()
    expect(cnpjDoRelatorio({...candidata,ativa:false},'org1','1')).toBeNull()
    expect(cnpjDoRelatorio({...candidata,cnpj:'00000000000000'},'org1','1')).toBeNull()
    expect(cnpjDoRelatorio(undefined,'org1','1')).toBeNull()
  })
  it('não usa o mesmo cache entre usuários, organizações, empresas e filtros', () => {
    const key = chaveRelatorioDisputas('homologacoes','u1','o1','e1',cnpj,periodo,'6')
    expect(chaveRelatorioDisputas('homologacoes','u2','o1','e1',cnpj,periodo,'6')).not.toEqual(key)
    expect(chaveRelatorioDisputas('homologacoes','u1','o2','e1',cnpj,periodo,'6')).not.toEqual(key)
    expect(chaveRelatorioDisputas('homologacoes','u1','o1','e2',cnpj,periodo,'6')).not.toEqual(key)
    expect(chaveRelatorioDisputas('homologacoes','u1','o1','e1',cnpj,{...periodo,de:'2025-01-01'},'6')).not.toEqual(key)
    expect(chaveRelatorioDisputas('homologacoes','u1','o1','e1',cnpj,periodo,'6,8')).not.toEqual(key)
  })
  it('não aceita datas inválidas, futuras, invertidas ou intervalos excessivos', () => {
    expect(periodoDisputasValido(periodo,periodo.ate)).toBe(true)
    for (const p of [{...periodo,de:'2026-02-30'}, {...periodo,ate:'2026-12-11'}, {...periodo,de:'2026-12-11'}, {...periodo,de:'2020-01-01'}])
      expect(periodoDisputasValido(p,periodo.ate)).toBe(false)
  })
  it('rejeita resposta de outro CNPJ, período ou modalidades', () => {
    for (const outros of [{cnpj:'10544921000150'},{de:'2025-01-01'}, {escopoModalidades:{liberadas:[5],restrito:true,parcial:false}}])
      expect(() => homologacoesRelatorio(resposta([],outros),escopo)).toThrow('recorte')
  })
  it('ignora modalidades não liberadas, datas fora do período e cadastro sem identificador', () => {
    const r = homologacoesRelatorio(resposta([
      compra([item(1),item(2,'2025-12-31'),item(3,'2026-12-11')]),
      compra([item(4)],{modalidade: 7}), compra([item(5)],{modalidade: null}), compra([item(6)],{controle:'cupom'}),
    ]),escopo)
    expect(r.itens).toBe(1)
    expect(r.compras[0].itens.map(i=>i.item)).toEqual([1])
    expect(r.parcial).toBe(true)
  })
  it('conta compras e itens distintos e não soma valores duplicados ou conflitantes', () => {
    const r = homologacoesRelatorio(resposta([
      compra([item(1),item(2)]),
      compra([item(1),item(2,periodo.ate,20),item(3,periodo.ate,null)],{controle:'10544921000150-1-9/2026'}),
      compra([item(1)],{controle:'10544921000150-1-000010/2026'}),
    ]),escopo)
    expect(r.compras).toHaveLength(2)
    expect(r.itens).toBe(4)
    expect(r.compras[0].itens.map(i=>i.valor)).toEqual([10.01,null,null])
    expect(r.compras[0].valor).toBeNull()
    expect(r.compras[1].valor).toBe(10.01)
  })
  it('não inventa disputas, derrotas ou receita quando há falha parcial ou vazio', () => {
    expect(homologacoesRelatorio(resposta([], {incompleto:true}),escopo)).toEqual({compras:[],itens:0,parcial:true})
    expect(homologacoesRelatorio(resposta([]),escopo)).toEqual({compras:[],itens:0,parcial:false})
    expect(() => homologacoesRelatorio(resposta([],{homologacoes:undefined}),escopo)).toThrow()
  })
})
