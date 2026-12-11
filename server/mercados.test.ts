import {createRequire} from 'node:module'
const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite')
function local(){const db=new DatabaseSync(':memory:');return {pipeline:async(cs:[string,unknown[]?][])=>cs.map(([s,a=[]])=>db.prepare(s).all(...a)),transacao:async(cs:[string,unknown[]?][])=>{db.exec('begin');try{for(const[s,a=[]]of cs)db.prepare(s).all(...a);db.exec('commit')}catch(e){db.exec('rollback');throw e}},consultar:async(s:string,a:unknown[]=[])=>db.prepare(s).all(...a)}}
import {describe,it,expect,vi} from 'vitest'
import {anunciosCaixa,anunciosJson,csvLinhas,urlPublica,ipPublico,coletarMercados,buscarAnuncios,prepararMercados,gravarAnuncios,importarCaixa} from './mercados.js'
const csv='Lista de Imóveis da Caixa;;Data de geração:;26/11/2026\nN° do imóvel;UF;Cidade;Bairro;Endereço;Preço;Valor de avaliação;Desconto;Financiamento;Descrição;Modalidade de venda;Link de acesso\n1444421729441;SP;ADAMANTINA;CENTRO;RUA A;136.584,86;217.000,00;37;Sim;"Casa; dois quartos";Venda Direta Online;https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=1444421729441\n'
describe('fontes dos mercados',()=>{
 it('isola módulo, estado e palavras-chave antes de paginar',async()=>{const t=local();await prepararMercados(t);await t.pipeline([["insert into mercados_anuncios(modulo,fonte,chave,titulo,uf,url,coletado_em) values('imoveis','caixa-sp','1','Casa com quintal','SP','https://fonte.com/1','2026-11-29'),('imoveis','caixa-rj','2','Casa com quintal','RJ','https://fonte.com/2','2026-11-29'),('outro','caixa-sp','3','Casa com quintal','SP','https://fonte.com/3','2026-11-29')"]]);expect(await buscarAnuncios(t,{modulo:'imoveis',busca:'quintal',uf:'SP'})).toMatchObject({total:1});expect((await buscarAnuncios(t,{modulo:'imoveis',busca:'apartamento'})).total).toBe(0)})
 it('lê o CSV CAIXA sem perder preço, descrição e data original',()=>{const a=anunciosCaixa(Buffer.from(csv,'latin1'),'SP');expect(a).toHaveLength(1);expect(a[0]).toMatchObject({valor:136584.86,data_fonte:'2026-11-26',descricao:expect.stringContaining('Casa; dois quartos')})})
 it('respeita aspas e quebras de linha e rejeita arquivos incompletos',()=>{expect(csvLinhas('"texto\ncom ; separador";b\n')).toEqual([['texto\ncom ; separador','b']]);expect(()=>csvLinhas('"aberto')).toThrow();expect(()=>anunciosCaixa(Buffer.from('<html>erro</html>'),'SP')).toThrow()})
 it('não permite destinos privados, IPs ou credenciais e só usa IPv4 público fixado',()=>{for(const u of ['http://a.com','https://127.0.0.1','https://[::1]','https://a:b@site.com','https://portal.local','https://a.com:3000'])expect(()=>urlPublica(u)).toThrow();for(const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.0.1','192.168.0.1','100.64.0.1','::ffff:127.0.0.1'])expect(ipPublico(ip)).toBe(false);expect(ipPublico('8.8.8.8')).toBe(true)})
 it('recusa anúncios duplicados, links executáveis e preço inválido',()=>{const a={id:'1',titulo:'Casa',url:'https://fonte.com/item',valor:100};expect(anunciosJson(Buffer.from(JSON.stringify([a])))).toHaveLength(1);for(const l of [[a,a],[{...a,url:'javascript:alert(1)'}],[{...a,valor:-2}]])expect(()=>anunciosJson(Buffer.from(JSON.stringify(l)))).toThrow()})
 it('falha de fonte preserva o catálogo e registra a falha',async()=>{const banco=vi.fn().mockResolvedValueOnce({id:'caixa-sp',modulo:'imoveis',tipo:'caixa',url:'https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_SP.csv'}).mockResolvedValue(null);expect(await coletarMercados(banco,{ler:async()=>{throw Error('503')}})).toMatchObject({erro:true});expect(banco.mock.calls.some(([u])=>String(u).includes('mercados_anuncios'))).toBe(false);expect(banco.mock.calls[1][1].method).toBe('PATCH')})
 it('só remove anúncios antigos depois de gravar uma lista completa',async()=>{const banco=vi.fn().mockResolvedValueOnce({id:'caixa-sp',modulo:'imoveis',tipo:'caixa',url:'https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_SP.csv'}).mockResolvedValue(null);expect(await coletarMercados(banco,{ler:async()=>Buffer.from(csv,'latin1'),turso:local()})).toMatchObject({coletados:1});expect(banco.mock.calls.map(([,op])=>op.method)).toEqual(['POST','PATCH'])})
 it('separa apenas modalidades explicitamente de leilão no módulo extrajudicial',async()=>{
  const t=local(),misturado=csv+csv.split('\n')[2].replace('1444421729441','1444421729442').replace('Venda Direta Online','Leilão SFI')+'\n'
  const banco=vi.fn().mockResolvedValueOnce({id:'caixa-leilao-sp',modulo:'leiloes-extrajudiciais',tipo:'caixa-leilao',url:'https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_SP.csv'}).mockResolvedValue(null)
  expect(await coletarMercados(banco,{ler:async()=>Buffer.from(misturado,'latin1'),turso:t})).toMatchObject({coletados:1})
  const r=await buscarAnuncios(t,{modulo:'leiloes-extrajudiciais'})
  expect(r.total).toBe(1);expect(r.anuncios[0].modalidade).toBe('Leilão SFI')
 })

})

describe('catálogo oficial dos mercados',()=>{
 it('guarda tipo, avaliação, desconto e financiamento da lista CAIXA',()=>{
  const [a]=anunciosCaixa(Buffer.from(csv,'latin1'),'SP')
  expect(a).toMatchObject({tipo:'Casa',titulo:'Casa · CENTRO',avaliacao:217000,desconto:37,financiamento:1})
 })
 it('regrava só os anúncios que mudaram e remove os que saíram da lista',async()=>{
  const t=local(),fonte={id:'caixa-sp',modulo:'imoveis'}
  await prepararMercados(t)
  const base=anunciosCaixa(Buffer.from(csv,'latin1'),'SP'),outro={...base[0],chave:'999',titulo:'Apartamento · BELA VISTA',tipo:'Apartamento',valor:90000}
  expect(await gravarAnuncios(t,fonte,[...base,outro])).toEqual({gravados:2,removidos:0})
  expect(await gravarAnuncios(t,fonte,[...base,outro])).toEqual({gravados:0,removidos:0})
  expect(await gravarAnuncios(t,fonte,[{...base[0],valor:120000}])).toEqual({gravados:1,removidos:1})
  const r=await buscarAnuncios(t,{modulo:'imoveis'})
  expect(r.total).toBe(1);expect(r.anuncios[0].valor).toBe(120000)
 })
 it('filtra por tipo de venda, tipo de imóvel, preço e financiamento e ordena por desconto',async()=>{
  const t=local(),fonte={id:'caixa-sp',modulo:'imoveis'},[a]=anunciosCaixa(Buffer.from(csv,'latin1'),'SP')
  await prepararMercados(t)
  await gravarAnuncios(t,fonte,[a,{...a,chave:'2',tipo:'Apartamento',modalidade:'Leilão SFI - Edital Único',valor:50000,desconto:60,financiamento:0}])
  expect((await buscarAnuncios(t,{modulo:'imoveis',venda:'leilao'})).anuncios.map(x=>x.chave)).toEqual(['2'])
  expect((await buscarAnuncios(t,{modulo:'imoveis',tipo:'Casa'})).total).toBe(1)
  expect((await buscarAnuncios(t,{modulo:'imoveis',precoMax:100000})).anuncios.map(x=>x.chave)).toEqual(['2'])
  expect((await buscarAnuncios(t,{modulo:'imoveis',financiamento:true})).anuncios.map(x=>x.chave)).toEqual(['1444421729441'])
  expect((await buscarAnuncios(t,{modulo:'imoveis',ordem:'maior_desconto'})).anuncios[0].chave).toBe('2')
  expect((await buscarAnuncios(t,{modulo:'imoveis',fonte:'caixa-sp',descontoMin:50})).anuncios.map(x=>x.chave)).toEqual(['2'])
  expect((await buscarAnuncios(t,{modulo:'imoveis',fonte:'outra-fonte'})).total).toBe(0)
  const facetas=await buscarAnuncios(t,{modulo:'imoveis',facetas:true})
  expect(facetas.facetas.fontes).toEqual([{valor:'caixa-sp',total:2}])
  await expect(buscarAnuncios(t,{modulo:'imoveis',precoMin:100000,precoMax:50000})).rejects.toThrow('mínimo')
  expect((await buscarAnuncios(t,{modulo:'imoveis',descontoMin:59})).anuncios.map(x=>x.chave)).toEqual(['2'])
  expect((await buscarAnuncios(t,{modulo:'imoveis',ordem:'maior_preco'})).anuncios[0].chave).not.toBe('2')
  const comFacetas=await buscarAnuncios(t,{modulo:'imoveis',uf:'SP',facetas:true})
  expect(comFacetas.facetas.ufs.length).toBeGreaterThan(0)
  expect(comFacetas.facetas.ufs.reduce((n,x)=>n+x.total,0)).toBeGreaterThanOrEqual(comFacetas.total)
  expect((await buscarAnuncios(t,{modulo:'imoveis',pagina:2,facetas:true})).facetas).toBeUndefined()
 })
})

describe('importação da lista da CAIXA pelo master',()=>{
 it('grava imóveis e leilões do estado e marca as duas fontes como atualizadas',async()=>{
  const t=local(),banco=vi.fn().mockResolvedValue(null)
  const texto=csv+csv.split('\n')[2].replace('1444421729441','1444421729442').replace('Venda Direta Online','Leilão SFI - Edital Único')+'\n'
  expect(await importarCaixa(t,banco,{uf:'SP',texto})).toMatchObject({uf:'SP',imoveis:2,leiloes:1})
  expect((await buscarAnuncios(t,{modulo:'imoveis'})).total).toBe(2)
  expect((await buscarAnuncios(t,{modulo:'leiloes-extrajudiciais'})).total).toBe(1)
  expect(banco.mock.calls.map(([u])=>u)).toEqual(['/rest/v1/mercados_fontes?id=eq.caixa-sp','/rest/v1/mercados_fontes?id=eq.caixa-leilao-sp'])
 })
 it('recusa estado diferente do arquivo',async()=>{await expect(importarCaixa(local(),vi.fn(),{uf:'RJ',texto:csv})).rejects.toThrow()})
})
