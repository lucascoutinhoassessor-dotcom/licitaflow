import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lerCsvPca, consultarCsvPca } from './coletar-pca-csv.mjs'
import { coletarCandidataPca, artefatoPcaConfirmado } from './coletar-candidata-pca.mjs'
import { criarCargaHttp } from '../server/mercado-carga-http.js'

const cnpj='03979663000198', ano=2027
const unit={cnpj, anoPca:ano, codigoUnidade:'929735', sequencialPca:1,
  quantidade:2, numeroControlePNCP:cnpj+'-0-000001/2027', razaoSocial:'TRIBUNAL', esfera:'E', nomeUnidade:'FUNDO'}
const meta={...unit,uf:'MS'}
const id=`${cnpj}/${ano}/1`
const plan={id,orgao:unit.razaoSocial,uf:meta.uf,esfera:unit.esfera}
const old={...plan,id:id+'/1',descricao:'DESCRIÇÃO ORIGINAL'}
const snapshot=(items=[old])=>({indice:Buffer.from(JSON.stringify({versao:1,fonte:'PNCP/PCA',
  escopo:'parcial',dataColeta:'2026-12-10',planos:[plan],itens:items}))})
const header='UASG;Id do item no PCA;Categoria do Item;Nome da Futura Contratação;Código da Classificação Superior (Classe/Grupo);Nome da Classificação Superior (Classe/Grupo);Nome do PDM do Item;Código do Item;Descrição do Item;Unidade de Fornecimento;Quantidade Estimada;Valor Total Estimado (R$);Data Desejada'
const first='929735;1;Material;;;;;;IGNORAR ALTERAÇÃO;UN;1;1,55;31/01/2027'
const second='929735;2;Material;Grupo;7;Classe;PDM;35;"Arquivo; ""duplo""\ncontinuação";UN;2;1.555,85;01/02/2027'
const make=(a=first,b=second)=>[header,a,b].filter(Boolean).join('\r\n')+'\r\n'
function fonte({csv=make(),unidades=[unit],metadata=meta,primary=false,calls=[]}={}) {
  return (input, init)=>{
    const url=new URL(input); calls.push(url.pathname)
    assert.equal(url.origin,'https://pncp.gov.br')
    assert.equal(init.redirect,'error')
    assert.equal(url.pathname.includes('/'+cnpj+'/pca/'+ano+'/'),true)
    if(url.pathname.endsWith('/unidades'))return Response.json(unidades)
    if(url.pathname.endsWith('/1/consolidado'))return Response.json(metadata)
    if(url.pathname.endsWith('/1/itens'))return primary ? Response.json([1,2].map(numeroItem=>({...unit,numeroItem,descricao:'OK'}))) : new Response(null,{status:504})
    if(url.pathname.endsWith('/csv'))return new Response(csv,{headers:{'content-type':'text/csv'}})
    throw new Error('inesperado')
  }
}

test('CSV aceita aspas, quebra de linha, separador escapado e BOM',async()=>{
  assert.deepEqual(lerCsvPca('"A;B";"C""D"\r\nE;"F\nG"\r\n'),[['A;B','C"D'],['E','F\nG']])
  const result=await consultarCsvPca(cnpj,ano,{fetcher:fonte({csv:'\uFEFF'+make()})})
  assert.equal(result.itens.length,2)
  assert.deepEqual(result.planosVerificados,[plan])
  assert.equal(result.itens[1].descricao,'Arquivo; "duplo"\ncontinuação')
  assert.equal(result.itens[1].valorEstimado,1555.85)
  assert.equal(result.itens[1].dataDesejada,'2027-02-01')
})
test('principal completa dispensa CSV; alternativa atualiza registro verificado sem duplicar',async()=>{
  const hits=[]
  await coletarCandidataPca(snapshot().indice,{fetcher:fonte({primary:true,calls:hits}),alvos:[{cnpj,ano}]})
  assert(!hits.some(p=>p.endsWith('/csv')))
  const x=await coletarCandidataPca(snapshot().indice,{fetcher:fonte(),alvos:[{cnpj,ano}]})
  assert.equal(x.coleta.alternativasConfirmadas,1)
  assert.equal(x.coleta.novosItens,1)
  const atualizado=JSON.parse(artefatoPcaConfirmado(x).indice).itens[0]
  assert.equal(atualizado.id,old.id)
  assert.equal(atualizado.orgao,old.orgao)
  assert.equal(atualizado.descricao,'IGNORAR ALTERAÇÃO')
  assert.equal(atualizado.valorEstimado,1.55)
  assert.equal(x.coleta.itensAtualizados,1)
  const y=await coletarCandidataPca(x.indice,{fetcher:fonte(),alvos:[{cnpj,ano}]})
  assert.equal(y.indice,x.indice)
  assert.equal(y.coleta.consultados,1)
})
test('CSV não confirma truncado, duplicado, identidade divergente, redirecionamento ou aspas inválidas',async()=>{
  const casos=[{csv:make(first,null)},{csv:make(first,first)},{csv:make(first,second.replace('929735','929734'))},
    {csv:make(first,second.replace('01/02','30/02'))},{metadata:{...meta,quantidade:1}},
    {metadata:{...meta,uf:'ZZ'}},{unidades:[{...unit,anoPca:2026}]}]
  for(const caso of casos)await assert.rejects(consultarCsvPca(cnpj,ano,{fetcher:fonte(caso)}),/não pôde/)
  assert.throws(()=>lerCsvPca('"sem fechar'))
  await assert.rejects(consultarCsvPca(cnpj,ano,{fetcher:()=>new Response(null,{status:302})}),/não pôde/)
})
test('falha nas duas rotas não vira sucesso nem afeta base original',async()=>{
  const original=snapshot().indice
  const r=await coletarCandidataPca(original,{fetcher:fonte({csv:'inválido'}),alvos:[{cnpj,ano}]})
  assert.equal(r.indice,original)
  assert.throws(()=>artefatoPcaConfirmado(r),/não confirmou/)
})

test('entrada GET do cron requer assinatura e processa só PCA; confirma foto atômica por reserva',async()=>{
  const env={VERCEL_ENV:'production',MERCADO_WORKER_AUTORIZADO:'1',MERCADO_COLETA_TRANSPORTE:'b'.repeat(40),
    MERCADO_COLETA_AGENDA:'a'.repeat(40),SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'c'.repeat(40)}
  const eventos=[]
  let reservado=false, conclusoes=0
  const fake=fonte()
  const fetcher=(input,init)=>{
    const u=new URL(input)
    if(u.hostname==='pncp.gov.br'){
      assert(!init.headers.Authorization,'segredo interno não pode ir ao PNCP')
      return fake(input,init)
    }
    assert.equal(u.hostname,'fixture.supabase.co')
    const rpc=u.pathname.split('/').at(-1), body=JSON.parse(init.body)
    eventos.push(rpc)
    switch(rpc) {
      case 'svc_dados_mercado_proxima':
        assert(body.p_base==='pca')
        if(reservado) return Response.json(null)
        reservado=true; return Response.json({id:'simulacao',reserva:'r'})
      case 'svc_dados_mercado_snapshot':
        assert(body.p_base==='pca'); return Response.json(null)
      case 'svc_dados_mercado_concluir':
        assert.equal(body.p_id,'simulacao'); assert.equal(body.p_reserva,'r')
        assert.equal(body.p_linhas,2)
        assert.equal(JSON.parse(JSON.parse(body.p_snapshot).arquivos.indice).itens[1].id,id+'/2')
        conclusoes++; return Response.json(true)
      default: throw new Error('RPC inesperada')
    }
  }
  const handler=criarCargaHttp({env,fetcher,referencia:async b=>{assert.equal(b,'pca'); return snapshot()}})
  const chamar=async(authorization,base)=>{
    const output={setHeader(){},status(n){this.http=n;return this},json(o){this.resposta=o;return this}}
    return handler({method:'GET',query:{base},headers:{authorization}},output)
  }
  assert.equal((await chamar('', 'pca')).http,401)
  assert.equal((await chamar('Bearer '+env.MERCADO_COLETA_AGENDA,['pca','homologadas'])).http,400)
  assert.equal(eventos.length,0)
  const ok=await chamar('Bearer '+env.MERCADO_COLETA_AGENDA,'pca')
  assert.equal(ok.http,200); assert.equal(ok.resposta.resultados[0].estado,'concluida')
  assert.equal(conclusoes,1)
  assert.equal((await chamar('Bearer '+env.MERCADO_COLETA_AGENDA,'pca')).resposta.resultados[0].estado,'sem_pedido')
  assert.equal(conclusoes,1)
})

test('fonte lida, mas novo item diverge do plano publicado: não informa sem mudança',async()=>{
  const original=snapshot().indice
  const r=await coletarCandidataPca(original,{fetcher:fonte({metadata:{...meta,uf:'SP'}}),alvos:[{cnpj,ano}]})
  assert.equal(r.indice,original)
  assert.equal(r.coleta.itensRecusados,2)
  assert.throws(()=>artefatoPcaConfirmado(r),/não confirmou/)
})
