import { describe, expect, it } from 'vitest'
import { avaliarCoberturaLeitor } from './leitorCobertura.js'
const texto = `[Página 6] 8.1.3. O licitante deverá declarar em campo próprio do sistema eletrônico:
I. que cumpre os requisitos de habilitação e atende integralmente ao edital.
II. que inexistem fatos impeditivos para a sua habilitação. 8.2. A declaração falsa é punível.
[Página 10] 11. Habilitação 11.6.2. Documentação relativa à Regularidade Fiscal
a) Inscrição no Cadastro Nacional de Pessoa Jurídica - CNPJ.
b) Inscrição no cadastro estadual ou municipal, se houver, pertinente ao seu ramo.
c) Prova de regularidade perante o Fundo de Garantia por Tempo de Serviço.
[Página 11] 11.7. Documentação complementar a ser anexada
11.7.1. Termo de compromisso, caso o licitante esteja organizado como consórcio.
11.7.2. Documentação relativa à qualificação técnica a) Atestado que comprove o fornecimento de objeto similar.
12. Julgamento da habilitação.`
const doc = {id:'D1', lido:true,texto,titulo:'Edital teste'}
describe('cobertura documental',()=>{
 it('aponta CNPJ e alíneas condicionais sem torná-las obrigatórias',()=>{
  const r=avaliarCoberturaLeitor([doc],{habilitacao:[],proposta:[],participacao:[]})
  expect(r.trechosIdentificados).toBe(7)
  expect(r.pendentes).toContainEqual(expect.objectContaining({pagina:10,item:'11.6.2 a)',texto:expect.stringContaining('CNPJ')}))
  expect(r.pendentes).toContainEqual(expect.objectContaining({pagina:11,item:'11.7.1',texto:expect.stringContaining('caso')}))
 })
 it('não aceita fonte errada, alegação sem citação ou agrupar várias alíneas',()=>{
  const r=avaliarCoberturaLeitor([doc],{habilitacao:[{trecho:{documento:'D2',conferido:true,texto:'Inscrição no Cadastro Nacional de Pessoa Jurídica - CNPJ.'}},{trecho:{documento:'D1',conferido:false,texto:'Inscrição no Cadastro Nacional de Pessoa Jurídica - CNPJ.'}},{trecho:{documento:'D1',conferido:true,texto:'Inscrição no Cadastro Nacional de Pessoa Jurídica - CNPJ. b) Inscrição no cadastro estadual ou municipal, se houver, pertinente ao seu ramo.'}}],proposta:[],participacao:[]})
  expect(r.trechosSemCitacao).toBe(6)
  expect(r.pendentes.some(x=>x.item==='11.6.2 b)')).toBe(true)
 })
 it('marca arquivos escaneados ou incompletos sem inventar conteúdo',()=>{
  const r=avaliarCoberturaLeitor([{...doc,escaneado:true},{id:'D2',titulo:'Anexo',lido:false,texto:'',escaneado:false}],{habilitacao:[],proposta:[],participacao:[]})
  expect(r.arquivosComLimitacao).toEqual(['Edital teste','Anexo'])
  expect(r.pendentes).toEqual([])
 })
})
