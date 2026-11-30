import {consultaFts} from './turso-regras.js'
import { lookup } from 'node:dns/promises'
import https from 'node:https'
import { isIP } from 'node:net'
const UFS='AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ')
const erro=(m,status=400)=>Object.assign(new Error(m),{status})
export function urlPublica(valor) {
 let u;try{u=new URL(valor)}catch{throw erro('URL inválida')}
 const h=u.hostname.toLowerCase()
 if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443'||isIP(h)||h.includes(':')||!h.includes('.')||/\.(local|localhost|internal|test)$/.test(h))throw erro('Use um endereço HTTPS público, sem credenciais')
 return u
}
export function ipPublico(ip) {
 if(isIP(ip)!==4)return false // IPv6 exige validação própria; não aceita mapeamento de endereços privados.
 const [a,b]=ip.split('.').map(Number)
 return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&[0,168].includes(b)||a===100&&b>=64&&b<=127||a===198&&[18,19].includes(b))
}
/** DNS validado e fixado na conexão TLS. Sem redirects, cookies ou credenciais. */
export async function lerFeedPublico(url,{resolver=lookup,solicitar=https.get}={}) {
 const u=urlPublica(url), destinos=await resolver(u.hostname,{all:true,family:4})
 if(!destinos.length||destinos.some(d=>!ipPublico(d.address)))throw erro('O endereço não pode apontar para uma rede privada')
 return new Promise((resolve,reject)=>{
  const req=solicitar(u,{family:4,autoSelectFamily:false,lookup:(_h,op,cb)=>op?.all?cb(null,destinos):cb(null,destinos[0].address,4),headers:{'User-Agent':'LicitaForce/1.0 catalogo-publico'},timeout:15000},r=>{
   if(r.statusCode!==200){r.resume();reject(Object.assign(erro('A fonte não respondeu com uma lista completa',502),{fonteStatus:r.statusCode}));return}
   let bytes=0;const partes=[]
   r.on('data',b=>{bytes+=b.length;if(bytes>8*1024*1024){req.destroy(erro('Fonte acima do limite de 8 MB'));return}partes.push(b)})
   r.on('end',()=>resolve(Buffer.concat(partes)));r.on('error',reject)
  });req.on('timeout',()=>req.destroy(erro('Tempo de consulta da fonte excedido',504)));req.on('error',reject)
 })
}
export function csvLinhas(texto) {
 const linhas=[];let linha=[],campo='',aspas=false
 for(let i=0;i<texto.length;i++){const c=texto[i];if(c==='"'){if(aspas&&texto[i+1]==='"'){campo+='"';i++}else aspas=!aspas}else if(!aspas&&(c===';'||c==='\n')){linha.push(campo.trim());campo='';if(c==='\n'){linhas.push(linha);linha=[]}}else if(c!=='\r')campo+=c}
 if(aspas)throw erro('CSV incompleto');if(campo||linha.length){linha.push(campo.trim());linhas.push(linha)}return linhas
}
const moeda=v=>{const n=Number(String(v??'').replace(/\./g,'').replace(',','.'));return Number.isFinite(n)&&n>0?n:null}
export function anunciosCaixa(bytes,uf) {
 if(!UFS.includes(uf))throw erro('Estado inválido')
 const texto=new TextDecoder('windows-1252').decode(bytes), geracao=texto.match(/Data de gera[çc][aã]o:;\s*(\d{2})\/(\d{2})\/(\d{4})/i)
 if(!geracao||!texto.includes('Link de acesso'))throw erro('Formato da lista CAIXA não reconhecido')
 const data=`${geracao[3]}-${geracao[2]}-${geracao[1]}`
 const itens=csvLinhas(texto).filter(l=>/^\d{8,18}$/.test(l[0]??'')).map(l=>{
  if(l.length<12||l[1]!==uf||urlPublica(l[11]).hostname!=='venda-imoveis.caixa.gov.br')throw erro('Registro CAIXA inválido')
  return {chave:l[0],titulo:l[9].slice(0,180)||'Imóvel CAIXA',descricao:`${l[4]} · ${l[3]} · ${l[9]}`,uf,cidade:l[2],valor:moeda(l[5]),url:l[11],modalidade:l[10],data_fonte:data}
 });if(itens.length>10000)throw erro('Lista acima de 10 mil anúncios');return itens
}
export function anunciosJson(bytes) {
 let j;try{j=JSON.parse(new TextDecoder().decode(bytes))}catch{throw erro('A fonte deve fornecer JSON válido')}
 const lista=Array.isArray(j)?j:j.itens
 if(!Array.isArray(lista)||lista.length>10000)throw erro('A fonte deve fornecer uma lista completa de até 10 mil anúncios')
 const ids=new Set()
 return lista.map(l=>{
  const chave=String(l.id??'');if(!chave||chave.length>150||ids.has(chave)||typeof l.titulo!=='string'||!l.titulo.trim())throw erro('Anúncio sem identificação, duplicado ou sem título');ids.add(chave)
  const url=urlPublica(l.url).href,valor=l.valor==null?null:Number(l.valor)
  if(valor!==null&&(!Number.isFinite(valor)||valor<0))throw erro('Valor inválido')
  const data=l.dataPublicacao??null;if(data!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(data))throw erro('Data inválida')
  return {chave,titulo:l.titulo.slice(0,200),descricao:String(l.descricao??'').slice(0,8000),uf:UFS.includes(l.uf)?l.uf:null,cidade:String(l.cidade??'').slice(0,100),valor,url,modalidade:String(l.modalidade??'').slice(0,100),data_fonte:data}
 })
}
export async function coletarMercados(banco,{ler=lerFeedPublico,turso}={}) {
 const fonte=await banco('/rest/v1/rpc/mercados_retirar_fonte',{method:'POST',body:'{}'})
 if(!fonte)return {coletados:0}
 let etapa='leitura'
 try {
  const bytes=await ler(fonte.url);etapa='formato';const uf=['caixa','caixa-leilao'].includes(fonte.tipo)?fonte.id.slice(-2).toUpperCase():null
  const itens=fonte.tipo==='caixa'?anunciosCaixa(bytes,uf):fonte.tipo==='caixa-leilao'?anunciosCaixa(bytes,uf).filter(a=>/leil[aã]o/i.test(a.modalidade??'')):anunciosJson(bytes),em=new Date().toISOString()
  if(!turso)throw erro('Catálogo de anúncios indisponível',503)
  etapa='catalogo';await prepararMercados(turso)
  etapa='gravacao';for(let i=0;i<itens.length;i+=200)await turso.transacao(itens.slice(i,i+200).map(it=>['insert into mercados_anuncios(modulo,fonte,chave,titulo,descricao,uf,cidade,valor,url,modalidade,data_fonte,coletado_em) values(?,?,?,?,?,?,?,?,?,?,?,?) on conflict(modulo,fonte,chave) do update set titulo=excluded.titulo,descricao=excluded.descricao,uf=excluded.uf,cidade=excluded.cidade,valor=excluded.valor,url=excluded.url,modalidade=excluded.modalidade,data_fonte=excluded.data_fonte,coletado_em=excluded.coletado_em',[fonte.modulo,fonte.id,it.chave,it.titulo,it.descricao,it.uf,it.cidade,it.valor,it.url,it.modalidade,it.data_fonte,em]]))
  etapa='conclusao';await turso.pipeline([['delete from mercados_anuncios where modulo=? and fonte=? and coletado_em < ?',[fonte.modulo,fonte.id,em]]])
  await banco('/rest/v1/mercados_fontes?id=eq.'+fonte.id,{method:'PATCH',body:JSON.stringify({ultima_coleta:em,erro:null,registros:itens.length})})
  return {fonte:fonte.id,coletados:itens.length}
 }catch(e){const codigo=String(e?.code??e?.fonteStatus??e?.status??'FALHA').replace(/[^A-Z0-9_]/g,'').slice(0,60);await banco('/rest/v1/mercados_fontes?id=eq.'+fonte.id,{method:'PATCH',body:JSON.stringify({erro:`Não foi possível atualizar a fonte (${etapa}). Os últimos registros foram preservados.`})});return {fonte:fonte.id,erro:true,etapa,codigo}}
}

const ESQUEMA_MERCADOS=[
 `create table if not exists mercados_anuncios(modulo text not null,fonte text not null,chave text not null,titulo text not null,descricao text,uf text,cidade text,valor real,url text not null,modalidade text,data_fonte text,coletado_em text not null,primary key(modulo,fonte,chave))`,
 `create index if not exists mercados_anuncios_modulo on mercados_anuncios(modulo,uf,data_fonte desc)`,
 `create virtual table if not exists mercados_fts using fts5(titulo,descricao,cidade,content='mercados_anuncios',content_rowid='rowid',tokenize='unicode61 remove_diacritics 2')`,
 `create trigger if not exists mercados_ai after insert on mercados_anuncios begin insert into mercados_fts(rowid,titulo,descricao,cidade) values(new.rowid,new.titulo,new.descricao,new.cidade); end`,
 `create trigger if not exists mercados_ad after delete on mercados_anuncios begin insert into mercados_fts(mercados_fts,rowid,titulo,descricao,cidade) values('delete',old.rowid,old.titulo,old.descricao,old.cidade); end`,
 `create trigger if not exists mercados_au after update on mercados_anuncios when old.titulo is not new.titulo or old.descricao is not new.descricao or old.cidade is not new.cidade begin insert into mercados_fts(mercados_fts,rowid,titulo,descricao,cidade) values('delete',old.rowid,old.titulo,old.descricao,old.cidade); insert into mercados_fts(rowid,titulo,descricao,cidade) values(new.rowid,new.titulo,new.descricao,new.cidade); end`,
]
export async function prepararMercados(turso){await turso.pipeline(ESQUEMA_MERCADOS.map(s=>[s]))}
/** Somente o handler que confirmou a compra e a organização pode chamar esta busca. */
export async function buscarAnuncios(turso,{modulo,busca='',uf='',pagina=1}){
 await prepararMercados(turso)
 const onde=['modulo=?'],args=[modulo],q=consultaFts(busca)
 if(busca&&!q)throw erro('Informe uma palavra-chave')
 if(q){onde.push('rowid in(select rowid from mercados_fts where mercados_fts match ?)');args.push(q)}
 if(uf){onde.push('uf=?');args.push(uf)}
 const [conta,anuncios]=await Promise.all([turso.consultar('select count(*) n from mercados_anuncios where '+onde.join(' and '),args),turso.consultar('select * from mercados_anuncios where '+onde.join(' and ')+' order by data_fonte desc,coletado_em desc,fonte,chave limit 20 offset ?',[...args,(pagina-1)*20])])
 return {anuncios,total:Number(conta[0]?.n??0)}
}
