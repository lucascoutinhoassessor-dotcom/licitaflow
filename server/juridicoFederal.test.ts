import {describe,it,expect,vi} from 'vitest'
import {analisarPaginaFederal,arquivoFederal,classificarPecaFederal,coletarFederais,lerFederal,urlFederal} from './juridicoFederal.js'
const url='https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/rio-de-janeiro/pregao-1'
const html=`<html><h1 class="documentFirstHeading">Pregão Eletrônico nº 1/2026</h1><a href="${url}/recurso.pdf/view">Recurso da empresa</a><a href="${url}/contrarrazoes.pdf/view">Contrarrazões ao recurso</a><a href="${url}/impugnacoes">Impugnações</a><a href="${url}/edital.pdf/view">Edital</a></html>`
describe('peças em páginas oficiais federais',()=>{
 it('aceita somente documentos dos órgãos cadastrados, sem URLs privadas ou redirecionamentos externos',()=>{
  expect(arquivoFederal(url+'/recurso.pdf/view')).toBe(url+'/recurso.pdf')
  for(const u of ['https://127.0.0.1/a.pdf','https://www.gov.br.evil.com/pf/pt-br/assuntos/licitacoes/a.pdf','https://www.gov.br/pf/pt-br/assuntos/licitacoes/%2e%2e/a.pdf','https://www.gov.br/pf/pt-br/assuntos/licitacoes/a.pdf?url=http://localhost','https://user:secret@www.gov.br/pf/pt-br/assuntos/licitacoes/a.pdf','https://www.gov.br/pf/pt-br/noticias/a.pdf'])expect(arquivoFederal(u)).toBeNull()
  expect(urlFederal(url,'desconhecido')).toBeNull()
 })
 it('distingue os cinco tipos por nome, sem transformar o edital e recursos financeiros em peças',()=>{
  for(const[n,t]of [['Pedido de esclarecimento','esclarecimento'],['Impugnação ao edital','impugnacao'],['Intenção de recurso','intencao-recurso'],['Recurso administrativo','recurso'],['Contrarrazões ao recurso','contrarrazoes']])expect(classificarPecaFederal(n).map(x=>x.tipo)).toEqual([t])
  expect(classificarPecaFederal('Edital item 9 - recurso e impugnação')).toEqual([])
  expect(classificarPecaFederal('Plano de recursos financeiros')).toEqual([])
  expect(classificarPecaFederal('Decisão sobre impugnação')[0].papel).toBe('resposta')
 })
 it('preserva certame e UF nas pastas jurídicas sem inferir lei ou data de sessão',()=>{
  const r=analisarPaginaFederal(html,{fonte:'pf',url})
  expect(r.processo).toMatchObject({numero:'1/2026',modalidade:'Pregão eletrônico',uf:'RJ',lei14133:null,sessao:null})
  expect(r.pecas.map(p=>p.tipo)).toEqual(['recurso','contrarrazoes'])
  expect(r.paginas).toHaveLength(1)
  const filho=analisarPaginaFederal(`<h1 class="documentFirstHeading">Impugnações</h1><a href="${url}/impugnacoes/pedido.pdf/view">Pedido de Impugnação</a>`,{fonte:'pf',url:url+'/impugnacoes',processo:r.processo})
  expect(filho.processos[0].numero).toBe('1/2026');expect(filho.pecas[0].tipo).toBe('impugnacao')
 })
 it('não mistura concorrências de tabelas diferentes nem certame sem identificação segura',()=>{
  const base='https://www.gov.br/mcom/pt-br/acesso-a-informacao/licitacoes-e-contratos-1',p=(n:string)=>`<td><a href="${base}/arquivos/${n}.pdf/@@display-file/file">Recurso</a></td>`
  const t=`<table><tr><td>Concorrência 1/2026</td><td>Publicidade</td>${p('a')}</tr></table><table><tr><td>Concorrência antiga sem número</td>${p('b')}</tr></table><table><tr><td>Concorrência 2/2026</td><td>Marketing</td>${p('c')}</tr></table>`
  const r=analisarPaginaFederal(t,{fonte:'mcom',url:base+'/concorrencia'})
  expect(r.processos.map(p=>[p.numero,p.pecas.length])).toEqual([['1/2026',1],['2/2026',1]])
  expect(r.processos[0].pecas[0].arquivo_url).toContain('/a.pdf/')
  expect(JSON.stringify(r)).not.toContain('/b.pdf/')
 })
 it('segue paginação local e ignora irmãos, redes sociais e links malformados',()=>{
  const r=analisarPaginaFederal(html+`<a href="${url}?b_start=20">Próxima</a><a href="https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/outro">Outro</a><a href="http://[">Ruim</a>`,{fonte:'pf',url})
  expect(r.paginas.some(p=>p.url.endsWith('?b_start=20'))).toBe(true)
  expect(r.paginas.some(p=>p.url.endsWith('/outro'))).toBe(false)
 })
 it('limita bytes reais e recusa redirecionamento fora do órgão',async()=>{
  await expect(lerFederal(url,{fonte:'pf',maxBytes:3,fetcher:async()=>new Response('1234')})).rejects.toThrow('limite')
  const fetcher=vi.fn(async()=>new Response(null,{status:302,headers:{location:'https://evil.com/a'}}))
  await expect(lerFederal(url,{fonte:'pf',fetcher})).rejects.toThrow('fora do órgão');expect(fetcher).toHaveBeenCalledTimes(1)
 })
 it('falha não grava uma lista vazia como sucesso nem apaga o índice anterior',async()=>{
  const rpc=vi.fn().mockResolvedValueOnce({fonte:'pf',url,reserva:'x'}).mockResolvedValue(null)
  const r=await coletarFederais({rpc,fetcher:async()=>new Response('temporário',{status:503})})
  expect(r.feitos[0]).toMatchObject({erro:true});expect(rpc).toHaveBeenCalledWith('pecas_federais_gravar',expect.objectContaining({p_erro:expect.stringContaining('503')}))
  expect(rpc.mock.calls.some(([n,p])=>n==='pecas_federais_gravar'&&p.p_processos)).toBe(false)
 })
 it('grava documentos e páginas descobertas com o contexto e sem executar o HTML',async()=>{
  const rpc=vi.fn().mockResolvedValueOnce({fonte:'pf',url,reserva:'x'}).mockResolvedValueOnce({pecas:2}).mockResolvedValue(null)
  const r=await coletarFederais({rpc,fetcher:async()=>new Response(html,{headers:{'content-type':'text/html'}})})
  expect(r.feitos).toEqual([{fonte:'pf',pecas:2,paginas:1}])
  expect(rpc).toHaveBeenCalledWith('pecas_federais_gravar',expect.objectContaining({p_reserva:'x',p_processos:[expect.objectContaining({numero:'1/2026'})]}))
 })
})
