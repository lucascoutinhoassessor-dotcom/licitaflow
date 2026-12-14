import {describe,it,expect} from 'vitest'
import {classificarCatalogo,estudarPrecos} from './estudoPrecos'
import type {CompraPreco,HistoricoPrecos} from './precos'
const periodo={de:'2026-01-01',ate:'2026-12-31'},item={unidade:'UN',descricao:'Microcomputador',catalogo_nome:'Microcomputador'}
const compra=(preco:number,i:number,extra:Partial<CompraPreco>={}):CompraPreco=>({idCompra:'1584190590012202'+String(i),numeroItem:i,data:'2026-06-01',dataCompra:null,preco,quantidade:10,unidade:'UNIDADE',descricao:'Microcomputador',fornecedor:'Empresa',cnpj:'12345678000190',marca:null,orgao:'Órgão',uasg:'158419',uf:'SP',municipio:null,modalidade:6,objeto:null,detalhe:null,unidadeCompradora:null,...extra})
const historico=(compras:CompraPreco[],incompleto=false):HistoricoPrecos=>({tipo:'M',codigo:1,total:compras.length,compras,unidades:[],marcas:[],incompleto})
describe('estudo de preços',()=>{
 it('calcula referência sem custo do cliente e separa valor extremo',()=>{const e=estudarPrecos(historico([100,110,115,120,125,130,10000].map((p,i)=>compra(p,i))),item,periodo)!;expect(e.mediana).toBe(117.5);expect(e.excluidos).toBe(1);expect(e.amostra).toBe(6);expect(e.evidencias).toHaveLength(6);expect(e.metodo).toBe('ponderado-v3')})
 it('não mistura unidades, dados inválidos, duplicatas ou compras fora do período',()=>{const c=compra(100,1);const e=estudarPrecos(historico([c,c,compra(999,2,{unidade:'CAIXA'}),compra(Infinity,3),compra(50,4,{data:'2024-01-01'})]),item,periodo)!;expect(e.amostra).toBe(1);expect(e.mediana).toBe(100);expect(e.avisos.join(' ')).toContain('Amostra pequena');expect(estudarPrecos(historico([compra(99,1,{unidade:'CAIXA'})]),item,periodo)).toBeNull()})
 it('preserva origem e sinaliza cobertura incompleta',()=>{const e=estudarPrecos(historico([compra(100,1)],true),item,periodo)!;expect(e.incompleto).toBe(true);expect(e.evidencias[0]).toMatchObject({data:'2026-06-01',orgao:'Órgão',quantidade:10,uf:'SP'});expect(e.avisos.join(' ')).toContain('consulta parcial')})
 it('não escolhe automaticamente catálogo sem correspondência',()=>{const candidatos=[{tipo:'M' as const,codigo:1,nome:'CANETA ESFEROGRÁFICA',classe:''},{tipo:'M' as const,codigo:2,nome:'MICROCOMPUTADOR',classe:''}];expect(classificarCatalogo('Microcomputador',candidatos).map(v=>v.item.codigo)).toEqual([2])})
})

describe('Cotador com dados concretos do catálogo',()=>{
 it('compara bobina com bobina da mesma capacidade, mesmo com sigla diferente na fonte',()=>{
  const compras=[compra(500,1,{unidade:'BOB',capacidade:5000}),compra(520,2,{unidade:'BOB',capacidade:5000}),compra(540,3,{unidade:'BOB',capacidade:5000}),compra(900,4,{unidade:'BOB',capacidade:10000}),compra(2,5,{unidade:'UN'}),compra(1000,6,{unidade:'BOB'})]
  const e=estudarPrecos(historico(compras),{unidade:'BOBINA 5000',descricao:'Microcomputador'},periodo)
  expect(e).toMatchObject({unidade:'BOB',amostra:3,mediana:520})
 })
 it('frasco-ampola da fonte (FR-AM) casa com o frasco-ampola do edital e traz marcas e fornecedores',()=>{
  const compras=[31,32,33,34,36].map((p,i)=>compra(p,i+1,{unidade:'FR-AM',capacidade:10,medida:'ML',marca:'BAXTER',fornecedor:i<3?'BAXTER HOSPITALAR LTDA':'OUTRA LTDA'}))
  const e=estudarPrecos({...historico(compras),exato:true},{unidade:'FRASCO-AMPOLA 10 ML',descricao:'Multivitaminas'},periodo,{codigo_item:449107})
  expect(e).toMatchObject({base:'item_exato',codigo_item:449107,amostra:5,mediana:33,marcas:[{nome:'BAXTER',n:5}],fornecedores:[{nome:'BAXTER HOSPITALAR LTDA',n:3},{nome:'OUTRA LTDA',n:2}]})
  expect(e?.avisos.at(-1)).toMatch(/mesmo item do catálogo informado no edital/)
 })
})

describe('estudo ponderado (aderência, escala, região e data)',()=>{
 it('lê as medidas da descrição',async()=>{
  const {especificacoes,especificacaoDivergente}=await import('./estudoPrecos')
  const e=especificacoes('Papel A4 75g/m2, branco, resma com 500 folhas')
  expect(e.get('formato')).toEqual(new Set([4]));expect(e.get('massa')).toEqual(new Set([75]));expect(e.get('folhas')).toEqual(new Set([500]))
  expect(especificacoes('Álcool etílico 70%, frasco 1 L').get('volume')).toEqual(new Set([1000]))
  expect(especificacoes('Cabo de rede CAT 6, 305 m').get('categoria')).toEqual(new Set([6]))
  expect(especificacoes('Entrega de 5 a 10 dias').size).toBe(0)
  expect(especificacaoDivergente(especificacoes('papel 75g'),especificacoes('papel 90 g'))).toBe('massa')
  expect(especificacaoDivergente(especificacoes('papel 75g'),especificacoes('papel A4'))).toBeNull()
 })
 it('tira do estudo as compras com medida diferente e prioriza as de descrição parecida',()=>{
  const c=(p:number,i:number,descricao:string)=>compra(p,i,{descricao})
  const h=historico([c(25,1,'PAPEL A4 75G BRANCO'),c(26,2,'Papel sulfite A4 75 g/m2'),c(24,3,'PAPEL A4 75G'),c(40,4,'PAPEL A4 90G'),c(41,5,'PAPEL A4 90 G/M2'),c(80,6,'CANETA ESFEROGRAFICA AZUL')])
  const e=estudarPrecos(h,{unidade:'UN',descricao:'Papel A4 75g, branco'},periodo)!
  expect(e).toMatchObject({amostra:3,mediana:25,divergentes:2,menos_aderentes:1})
  expect(e.avisos.join(' ')).toContain('medida diferente')
  expect(e.evidencias.every(x=>(x.aderencia??0)>=.5)).toBe(true)
 })
 it('quantidade parecida, mesma UF e compras recentes pesam mais na referência',()=>{
  const lista=[compra(10,1,{quantidade:100000,uf:'RJ',data:'2025-02-01'}),compra(11,2,{quantidade:90000,uf:'RJ',data:'2025-03-01'}),compra(20,3,{quantidade:100,uf:'SP',data:'2026-11-01'}),compra(21,4,{quantidade:120,uf:'SP',data:'2026-11-10'}),compra(22,5,{quantidade:80,uf:'SP',data:'2026-10-20'})]
  const e=estudarPrecos(historico(lista),{...item,quantidade:100},{de:'2025-01-01',ate:'2026-12-01'},{uf:'SP'})!
  expect(e.mediana).toBe(20)
  expect(e.referencia).toBeGreaterThan(20)
  expect(e.recortes).toMatchObject({uf:{n:3,mediana:21},quantidade:{n:3,mediana:21},recentes:{n:3,mediana:21}})
  expect(e.distribuicao).toHaveLength(5)
  expect(e.evidencias[0].preco).toBeGreaterThanOrEqual(20)
 })
 it('quantil ponderado com pesos iguais é o quantil comum',async()=>{
  const {quantilPonderado}=await import('./estudoPrecos')
  expect(quantilPonderado([[100,1],[110,1],[120,1],[130,1]],.5)).toBe(115)
  expect(quantilPonderado([[100,1],[200,3]],.5)).toBeGreaterThan(150)
 })
 it('mede a confiança',()=>{
  const muitas=Array.from({length:10},(_,i)=>compra(100+i,i))
  expect(estudarPrecos({...historico(muitas),exato:true},item,periodo,{codigo_item:1})!.confianca).toBe('alta')
  expect(estudarPrecos(historico([compra(100,1)]),item,periodo)!.confianca).toBe('baixa')
 })
})

describe('amostra estrita do Cotador',()=>{
 it('aceita capacidade unitária da fonte quando a unidade do item é UN',()=>{
  const compras=[1,2,3].map(i=>compra(25,i,{capacidade:1,medida:'UN'}))
  expect(estudarPrecos(historico(compras),item,periodo)).toMatchObject({amostra:3,compras_distintas:3})
 })
 it('não promove amostra com especificação divergente, mesmo com o código exato',()=>{
  const lista=[1,2,3].map(i=>compra(25,i,{descricao:'PAPEL A4 90G'}))
  expect(estudarPrecos({...historico(lista),exato:true},{unidade:'UN',descricao:'Papel A4 75g'},periodo)).toBeNull()
 })
 it('não usa a família inteira quando só dois itens têm descrição aderente',()=>{
  const lista=[compra(25,1,{descricao:'PAPEL A4 75G'}),compra(26,2,{descricao:'PAPEL A4 75G'}),compra(40,3,{descricao:'CANETA ESFEROGRÁFICA'})]
  const estudo=estudarPrecos(historico(lista),{unidade:'UN',descricao:'Papel A4 75g'},periodo)
  expect(estudo).toMatchObject({amostra:2,compras_distintas:2})
 })
 it('conta processos distintos em vez de múltiplos itens/fornecedores da mesma compra',()=>{
  const lista=[1,2,3].map(i=>compra(25,i,{idCompra:'um-unico-processo'}))
  expect(estudarPrecos(historico(lista),item,periodo)).toMatchObject({amostra:3,compras_distintas:1})
 })
})

describe('embalagem confirmada e pesos por certame',()=>{
 it('não compara caixas com conteúdo desconhecido dos dois lados',()=>{
  const caixas=[1,2,3].map(i=>compra(25,i,{unidade:'CAIXA'}))
  expect(estudarPrecos(historico(caixas),{...item,unidade:'CX'},periodo)).toBeNull()
 })
 it('não equipara volumes de unidade diferente só pelo mesmo número na embalagem',()=>{
  const compras=[compra(25,1,{unidade:'FR',capacidade:10,medida:'ML'}),compra(26,2,{unidade:'FR',capacidade:10,medida:'L'}),compra(28,3,{unidade:'FR',capacidade:10})]
  expect(estudarPrecos(historico(compras),{...item,unidade:'Frasco 10 mL'},periodo)).toMatchObject({amostra:1,compras_distintas:1})
 })
 it('não move referência e faixa ao replicar o preço de um certame em múltiplos itens',()=>{
  const base=[10,20,30,40,50].map((p,i)=>compra(p,i))
  const unico=estudarPrecos(historico(base),item,periodo)!
  const repetido=estudarPrecos(historico([...base,...Array.from({length:30},(_,i)=>compra(50,i+100,{idCompra:base[4].idCompra}))]),item,periodo)!
  expect(repetido).toMatchObject({amostra:35,compras_distintas:5,referencia:unico.referencia,p25:unico.p25,p75:unico.p75})
  expect(repetido.distribuicao?.filter(([preco])=>preco===50).reduce((sum,[,peso])=>sum+peso,0)).toBeCloseTo(unico.distribuicao?.at(-1)?.[1]??0)
 })
})
