// Somente páginas e documentos públicos dos órgãos abaixo. Sem cookies, login ou captcha.
export const FONTES_FEDERAIS={
 pf:{nome:'Polícia Federal',raiz:'https://www.gov.br/pf/pt-br/assuntos/licitacoes/'},
 mcom:{nome:'Ministério das Comunicações',raiz:'https://www.gov.br/mcom/pt-br/acesso-a-informacao/licitacoes-e-contratos-1/'},
}
const normalizar=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
const entidades=s=>String(s??'').replace(/&(?:amp|quot|apos|lt|gt|nbsp);|&#(?:x[0-9a-f]+|\d+);/gi,c=>{
 const nomes={'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>','&nbsp;':' '}
 if(nomes[c.toLowerCase()])return nomes[c.toLowerCase()]
 const n=c[2].toLowerCase()==='x'?parseInt(c.slice(3,-1),16):Number(c.slice(2,-1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):''
})
const texto=s=>entidades(String(s??'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim()
export function urlFederal(valor,fonte){
 const f=FONTES_FEDERAIS[fonte];if(!f)return null
 try{
  const u=new URL(entidades(valor),f.raiz)
  if(u.protocol!=='https:'||u.hostname!=='www.gov.br'||u.username||u.password||u.port||!(u.href.startsWith(f.raiz)||u.pathname===new URL(f.raiz).pathname.replace(/\/$/,''))||/%(?:2f|5c|2e|00)/i.test(u.pathname))return null
  for(const [k,v]of u.searchParams)if(!['b_start','b_size'].includes(k)||!/^\d{1,5}$/.test(v))return null
  u.hash='';return u.href.replace(/\/$/,'')
 }catch{return null}
}
export function arquivoFederal(valor){
 for(const fonte of Object.keys(FONTES_FEDERAIS)){
  const u=urlFederal(valor,fonte)
  if(u&&/\.pdf(?:\/view|\/@@(?:display-file|download)\/file)?$/i.test(u))return u.replace(/\/view$/i,'')
 }
 return null
}
/** O nome deve identificar a peça; uma cláusula do edital nunca vira um recurso por mencionar a palavra. */
export function classificarPecaFederal(nome){
 const n=texto(nome),s=normalizar(n).replace(/[_-]+/g,' ')
 if(!s||/^(?:edital\b|termo de referencia\b)|recursos (humanos|financeiros|naturais|orcamentarios)/.test(s))return []
 const papel=/\b(resposta|respostas|decisao|decisoes|julgamento|julgamentos)\b/.test(s)?'resposta':'pedido'
 const base={papel,titulo:n.slice(0,200),empresa:null,item:null,trecho:null,data:null}
 if(/intenc(?:ao|oes)(?: de)? (?:recurso|recorrer)/.test(s))return [{...base,tipo:'intencao-recurso'}]
 const tipos=[]
 if(/contrarraz|contra raz/.test(s))tipos.push('contrarrazoes')
 if(/\brecurso(s)?\b/.test(s)&&(!tipos.length||/recursos?\s*(?:,|e)\s*contrarraz/.test(s)))tipos.push('recurso')
 if(/impugna/.test(s))tipos.push('impugnacao')
 if(/esclarec/.test(s))tipos.push('esclarecimento')
 return tipos.map(tipo=>({...base,tipo}))
}
const UF_ESTADOS={'acre':'AC','alagoas':'AL','amapa':'AP','amazonas':'AM','bahia':'BA','ceara':'CE','distrito-federal':'DF','espirito-santo':'ES','goias':'GO','maranhao':'MA','mato-grosso':'MT','mato-grosso-do-sul':'MS','minas-gerais':'MG','para':'PA','paraiba':'PB','parana':'PR','pernambuco':'PE','piaui':'PI','rio-de-janeiro':'RJ','rio-grande-do-norte':'RN','rio-grande-do-sul':'RS','rondonia':'RO','roraima':'RR','santa-catarina':'SC','sao-paulo':'SP','sergipe':'SE','tocantins':'TO'}
function certame(titulo,url,fonte){
 const s=normalizar(titulo),m=/\b(pregao|concorrencia|dispensa|leilao)\b.{0,45}?\b(\d{1,6})\s*\/\s*(20\d{2})\b/.exec(s)
 if(!m)return null
 const nomes={pregao:'Pregão',concorrencia:'Concorrência',dispensa:'Dispensa',leilao:'Leilão'},nome=nomes[m[1]]
 return {url,orgao:FONTES_FEDERAIS[fonte].nome,municipio:null,uf:url.split('/').map(p=>UF_ESTADOS[p]).find(Boolean)??null,
 modalidade:/eletron/.test(s)?`${nome} ${['dispensa','concorrencia'].includes(m[1])?'eletrônica':'eletrônico'}`:nome,numero:`${m[2]}/${m[3]}`,objeto:titulo.slice(0,400),lei14133:null,sessao:null}
}
/** Descobre somente descendentes da página. O contexto acompanha pastas de esclarecimentos/recursos. */
export function analisarPaginaFederal(html,{fonte,url,processo=null}){
 const atual=urlFederal(url,fonte);if(!atual||arquivoFederal(atual))throw Error('Página federal inválida')
 if(fonte==='mcom')return analisarTabelaMcom(html,atual)
 const h=String(html),h1=texto(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(h)?.[1]??'')
 const links=[...h.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].flatMap(m=>{try{const url=urlFederal(new URL(entidades(m[1]),atual.split('?')[0]+'/').href,fonte);return url?[{url,nome:texto(m[2])}]:[]}catch{return []}})
 let contexto=certame(h1,atual,fonte)??processo
 if(!contexto){for(const a of links){if(atual.startsWith(a.url+'/'))contexto=certame(a.nome,a.url,fonte)??contexto}}
 const paginas=new Map(),pecas=new Map()
 for(const a of links){
  if(!a.url.startsWith(atual.split('?')[0]+'/')&&a.url.split('?')[0]!==atual.split('?')[0])continue
  const arquivo=arquivoFederal(a.url)
  if(arquivo){
   if(contexto)for(const c of classificarPecaFederal(a.nome||decodeURIComponent(arquivo.split('/').pop())))pecas.set(c.tipo+'|'+arquivo,{...c,arquivo_url:arquivo})
  }else if(a.url!==atual&&!/\.(?:zip|docx?|odt|xlsx?|csv|png|jpg|jpeg)(?:\/view)?$/i.test(a.url)){
   paginas.set(a.url,{url:a.url,processo:certame(a.nome,a.url,fonte)??contexto})
  }
 }
 const description=texto(/<div\b[^>]*id=["']parent-fieldname-description["'][^>]*>([\s\S]*?)<\/div>/i.exec(h)?.[1]??'')
 if(contexto&&contexto.url===atual&&description)contexto={...contexto,objeto:description.slice(0,400)}
 const lista=[...pecas.values()].slice(0,100)
 return {processo:contexto,paginas:[...paginas.values()].slice(0,200),pecas:lista,processos:contexto&&lista.length?[{...contexto,pecas:lista}]:[],incompleta:paginas.size>200||pecas.size>100}
}
function analisarTabelaMcom(html,url){
 const processos=new Map()
 for(const tabela of String(html).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)){
 let contexto=null
 for(const row of tabela[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const celulas=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>m[1])
  const novo=certame(texto(celulas[0]),url,'mcom')
  if(!novo&&/\bconcorrencia\b/.test(normalizar(texto(celulas[0]))))contexto=null
  if(novo){contexto={...novo,chave:url+'#'+novo.numero,objeto:texto(celulas[1]).slice(0,400)||novo.objeto};if(!processos.has(contexto.chave))processos.set(contexto.chave,{...contexto,pecas:[]})}
  if(!contexto)continue
  const p=processos.get(contexto.chave)
  for(const a of row[1].matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
   let arquivo;try{arquivo=arquivoFederal(new URL(entidades(a[1]),url).href)}catch{continue}
   if(!arquivo||!urlFederal(arquivo,'mcom'))continue
   for(const c of classificarPecaFederal(texto(a[2])))if(!p.pecas.some(x=>x.tipo===c.tipo&&x.arquivo_url===arquivo))p.pecas.push({...c,arquivo_url:arquivo})
  }
 }
 }
 const lista=[...processos.values()].filter(p=>p.pecas.length)
 return {processo:null,paginas:[],pecas:[],processos:lista.slice(0,30).map(p=>({...p,pecas:p.pecas.slice(0,100)})),incompleta:lista.length>30||lista.some(p=>p.pecas.length>100)}
}
/** Redirecionamentos continuam no mesmo órgão. Limite também na resposta sem Content-Length. */
export async function lerFederal(url,{fonte,fetcher=fetch,maxBytes=3*1024*1024,prazo=Infinity}={}){
 let atual=urlFederal(url,fonte);if(!atual)throw Error('Fonte federal inválida')
 for(let i=0;i<4;i++){
  if(Date.now()>=prazo)throw Error('Orçamento da coleta federal excedido')
  const r=await fetcher(atual,{headers:{'User-Agent':'LicitaForce/1.0 documentos-publicos','Accept':'text/html,application/pdf'},redirect:'manual',signal:AbortSignal.timeout(Math.min(15000,prazo-Date.now()))})
  if([301,302,303,307,308].includes(r.status)){atual=urlFederal(new URL(r.headers.get('location')??'',atual).href,fonte);if(!atual)throw Error('Redirecionamento fora do órgão');continue}
  if(!r.ok)throw Object.assign(Error('Fonte federal indisponível'),{status:502,fonteStatus:r.status})
  const leitor=r.body?.getReader();if(!leitor)throw Error('Fonte federal sem conteúdo')
  const partes=[];let n=0
  try{while(true){const {value,done}=await leitor.read();if(done)break;n+=value.length;if(n>maxBytes)throw Error('Arquivo federal acima do limite');partes.push(value)}}catch(e){await leitor.cancel().catch(()=>{});throw e}finally{leitor.releaseLock()}
  return {bytes:Buffer.concat(partes),tipo:r.headers.get('content-type')??'',url:atual}
 }
 throw Error('Redirecionamentos demais no órgão')
}

export async function coletarFederais({rpc,fetcher=fetch,lerTexto,agora=Date.now}){
 const inicio=agora(),feitos=[];let pdfs=0
 for(let i=0;i<2&&agora()-inicio<15000;i++){
  const p=await rpc('pecas_federais_proximo',{});if(!p)break
  const args={p_fonte:p.fonte,p_url:p.url,p_reserva:p.reserva}
  try{
   const {bytes,tipo}=await lerFederal(p.url,{fonte:p.fonte,fetcher,prazo:inicio+38000})
   const html=bytes.toString('utf8')
   if(!/text\/html/i.test(tipo)||!/<h1\b/i.test(html)||!/documentFirstHeading|parent-fieldname-title/i.test(html))throw Error('Página federal não reconhecida')
   const r=analisarPaginaFederal(html,p)
   if(r.incompleta)throw Error('Página acima do limite de coleta')
   const docs=r.processos.flatMap(p=>p.pecas),arquivos=[...new Set(docs.map(c=>c.arquivo_url))]
   const ordem=arquivos.length?arquivos.map((_,i)=>arquivos[(i+Number(p.pdf_cursor??0))%arquivos.length]):[]
   if(lerTexto)for(const url of ordem){
    if(pdfs>=2||agora()-inicio>18000)break
    pdfs++
    const lido=await lerTexto(url,fetcher,{maxPaginas:3}).catch(()=>null)
    if(lido?.texto)for(const c of docs)if(c.arquivo_url===url)c.texto=lido.texto.slice(0,2500)
   }
   const gravado=await rpc('pecas_federais_gravar',{...args,p_paginas:r.paginas,p_processos:r.processos})
   feitos.push({fonte:p.fonte,pecas:gravado?.pecas??0,paginas:r.paginas.length})
  }catch(e){
   await rpc('pecas_federais_gravar',{...args,p_erro:e?.fonteStatus?`Fonte oficial retornou HTTP ${e.fonteStatus}. Nova tentativa agendada.`:'A página oficial não foi atualizada nesta rodada. Nova tentativa agendada.'})
   feitos.push({fonte:p.fonte,erro:true})
  }
 }
 return {feitos}
}
