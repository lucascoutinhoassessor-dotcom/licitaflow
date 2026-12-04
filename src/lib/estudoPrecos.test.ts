import {describe,it,expect} from 'vitest'
import {classificarCatalogo,estudarPrecos} from './estudoPrecos'
import type {CompraPreco,HistoricoPrecos} from './precos'
const periodo={de:'2026-01-01',ate:'2026-12-31'},item={unidade:'UN',descricao:'Microcomputador',catalogo_nome:'Microcomputador'}
const compra=(preco:number,i:number,extra:Partial<CompraPreco>={}):CompraPreco=>({idCompra:'1584190590012202'+String(i),numeroItem:i,data:'2026-06-01',dataCompra:null,preco,quantidade:10,unidade:'UNIDADE',descricao:'Microcomputador',fornecedor:'Empresa',cnpj:'12345678000190',marca:null,orgao:'Órgão',uasg:'158419',uf:'SP',municipio:null,modalidade:6,objeto:null,detalhe:null,unidadeCompradora:null,...extra})
const historico=(compras:CompraPreco[],incompleto=false):HistoricoPrecos=>({tipo:'M',codigo:1,total:compras.length,compras,unidades:[],marcas:[],incompleto})
describe('estudo de preços',()=>{
 it('calcula referência sem custo do cliente e separa valor extremo',()=>{const e=estudarPrecos(historico([100,110,115,120,125,130,10000].map((p,i)=>compra(p,i))),item,periodo)!;expect(e.mediana).toBe(117.5);expect(e.excluidos).toBe(1);expect(e.amostra).toBe(6);expect(e.evidencias).toHaveLength(6);expect(e.metodo).toBe('mediana-iqr-v1')})
 it('não mistura unidades, dados inválidos, duplicatas ou compras fora do período',()=>{const c=compra(100,1);const e=estudarPrecos(historico([c,c,compra(999,2,{unidade:'CAIXA'}),compra(Infinity,3),compra(50,4,{data:'2024-01-01'})]),item,periodo)!;expect(e.amostra).toBe(1);expect(e.mediana).toBe(100);expect(e.avisos.join(' ')).toContain('Amostra pequena');expect(estudarPrecos(historico([compra(99,1,{unidade:'CAIXA'})]),item,periodo)).toBeNull()})
 it('preserva origem e sinaliza cobertura incompleta',()=>{const e=estudarPrecos(historico([compra(100,1)],true),item,periodo)!;expect(e.incompleto).toBe(true);expect(e.evidencias[0]).toMatchObject({data:'2026-06-01',orgao:'Órgão',quantidade:10,uf:'SP'});expect(e.avisos.join(' ')).toContain('consulta parcial')})
 it('não escolhe automaticamente catálogo sem correspondência',()=>{const candidatos=[{tipo:'M' as const,codigo:1,nome:'CANETA ESFEROGRÁFICA',classe:''},{tipo:'M' as const,codigo:2,nome:'MICROCOMPUTADOR',classe:''}];expect(classificarCatalogo('Microcomputador',candidatos).map(v=>v.item.codigo)).toEqual([2])})
})

describe('Cotador com dados concretos do catálogo',()=>{
 it('compara bobina com bobina da mesma capacidade, mesmo com sigla diferente na fonte',()=>{
  const compras=[compra(500,1,{unidade:'BOB',capacidade:5000}),compra(520,2,{unidade:'BOB',capacidade:5000}),compra(540,3,{unidade:'BOB',capacidade:5000}),compra(900,4,{unidade:'BOB',capacidade:10000}),compra(2,5,{unidade:'UN'})]
  const e=estudarPrecos(historico(compras),{unidade:'BOBINA 5000',descricao:'Embalagem'},periodo)
  expect(e).toMatchObject({unidade:'BOB',amostra:3,mediana:520})
 })
 it('frasco-ampola da fonte (FR-AM) casa com o frasco-ampola do edital e traz marcas e fornecedores',()=>{
  const compras=[31,32,33,34,36].map((p,i)=>compra(p,i+1,{unidade:'FR-AM',marca:'BAXTER',fornecedor:i<3?'BAXTER HOSPITALAR LTDA':'OUTRA LTDA'}))
  const e=estudarPrecos({...historico(compras),exato:true},{unidade:'FR',descricao:'Multivitaminas'},periodo,{codigo_item:449107})
  expect(e).toMatchObject({base:'item_exato',codigo_item:449107,amostra:5,mediana:33,marcas:[{nome:'BAXTER',n:5}],fornecedores:[{nome:'BAXTER HOSPITALAR LTDA',n:3},{nome:'OUTRA LTDA',n:2}]})
  expect(e?.avisos.at(-1)).toMatch(/mesmo item do catálogo informado no edital/)
 })
})
