import {consultaFts} from './turso-regras.js'
import { anunciosReceita, FEED_RECEITA } from './receita-leiloes.js'
import { createHash } from 'node:crypto'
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
 // Texto já decodificado vem da importação pelo master (o navegador lê o arquivo oficial baixado da CAIXA).
 const texto=typeof bytes==='string'?bytes:new TextDecoder('windows-1252').decode(bytes), geracao=texto.match(/Data de gera[çc][aã]o:;\s*(\d{2})\/(\d{2})\/(\d{4})/i)
 if(!geracao||!texto.includes('Link de acesso'))throw erro('Formato da lista CAIXA não reconhecido')
 const data=`${geracao[3]}-${geracao[2]}-${geracao[1]}`
 const itens=csvLinhas(texto).filter(l=>/^\d{8,18}$/.test(l[0]??'')).map(l=>{
  if(l.length<12||l[1]!==uf||urlPublica(l[11]).hostname!=='venda-imoveis.caixa.gov.br')throw erro('Registro CAIXA inválido')
  // A descrição da CAIXA começa pelo tipo ("Casa, 111.70 de área total, ..."): vira título curto e filtro.
  const tipo=(l[9].split(/[,;]/)[0]||'Imóvel').trim().slice(0,40),desconto=Number(String(l[7]??'').replace(',','.'))
  return {chave:l[0],titulo:`${tipo} · ${l[3]||l[2]}`.slice(0,180),descricao:`${l[4]} · ${l[3]} · ${l[9]}`,uf,cidade:l[2],valor:moeda(l[5]),url:l[11],modalidade:l[10],data_fonte:data,
   tipo,avaliacao:moeda(l[6]),desconto:Number.isFinite(desconto)&&desconto>0&&desconto<100?desconto:null,financiamento:/^sim$/i.test(l[8]??'')?1:/^n[aã]o$/i.test(l[8]??'')?0:null}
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
const COLUNAS=['titulo','descricao','uf','cidade','valor','url','modalidade','data_fonte','tipo','avaliacao','desconto','financiamento']
const hashAnuncio=a=>createHash('sha1').update(JSON.stringify(COLUNAS.map(c=>a[c]??null))).digest('base64').slice(0,16)

/**
 * Grava só o que mudou desde a última coleta da fonte: lê as chaves e os hashes guardados, insere ou atualiza
 * os anúncios novos/alterados e remove os que saíram da lista. As listas oficiais mudam pouco de um dia para o
 * outro, então a cota de escrita do Turso (compartilhada com as licitações) quase não é tocada.
 */
export async function gravarAnuncios(turso,fonte,itens,em=new Date().toISOString()){
 const guardados=new Map((await turso.consultar('select chave,hash from mercados_anuncios where modulo=? and fonte=?',[fonte.modulo,fonte.id])).map(l=>[l.chave,l.hash]))
 const novos=new Set(),mudam=[]
 for(const it of itens){novos.add(it.chave);const h=hashAnuncio(it);if(guardados.get(it.chave)!==h)mudam.push({...it,hash:h})}
 const sair=[...guardados.keys()].filter(k=>!novos.has(k))
 const campos=['modulo','fonte','chave',...COLUNAS,'hash','coletado_em']
 const sql=`insert into mercados_anuncios(${campos.join(',')}) values(${campos.map(()=>'?').join(',')}) on conflict(modulo,fonte,chave) do update set ${[...COLUNAS,'hash','coletado_em'].map(c=>`${c}=excluded.${c}`).join(',')}`
 for(let i=0;i<mudam.length;i+=200)await turso.transacao(mudam.slice(i,i+200).map(it=>[sql,[fonte.modulo,fonte.id,it.chave,...COLUNAS.map(c=>it[c]??null),it.hash,em]]))
 for(let i=0;i<sair.length;i+=200){const lote=sair.slice(i,i+200);await turso.transacao([[`delete from mercados_anuncios where modulo=? and fonte=? and chave in(${lote.map(()=>'?').join(',')})`,[fonte.modulo,fonte.id,...lote]]])}
 return {gravados:mudam.length,removidos:sair.length}
}

export async function coletarMercados(banco,{ler=lerFeedPublico,turso}={}) {
 const fonte=await banco('/rest/v1/rpc/mercados_retirar_fonte',{method:'POST',body:'{}'})
 if(!fonte)return {coletados:0}
 let etapa='leitura'
 try {
  const bytes=await ler(fonte.url);etapa='formato';const uf=['caixa','caixa-leilao'].includes(fonte.tipo)?fonte.id.slice(-2).toUpperCase():null
  const itens=fonte.url===FEED_RECEITA?await anunciosReceita(bytes,{ler,somenteVeiculos:fonte.modulo==='veiculos'}):fonte.tipo==='caixa'?anunciosCaixa(bytes,uf):fonte.tipo==='caixa-leilao'?anunciosCaixa(bytes,uf).filter(a=>/leil[aã]o/i.test(a.modalidade??'')):anunciosJson(bytes),em=new Date().toISOString()
  if(!turso)throw erro('Catálogo de anúncios indisponível',503)
  etapa='catalogo';await prepararMercados(turso)
  etapa='gravacao';const r=await gravarAnuncios(turso,fonte,itens,em)
  await banco('/rest/v1/mercados_fontes?id=eq.'+fonte.id,{method:'PATCH',body:JSON.stringify({ultima_coleta:em,erro:null,registros:itens.length})})
  return {fonte:fonte.id,coletados:itens.length,...r}
 }catch(e){
  const codigo=String(e?.code??e?.fonteStatus??e?.status??'FALHA').replace(/[^A-Za-z0-9_]/g,'').slice(0,40)
  const caixa=['caixa','caixa-leilao'].includes(fonte.tipo)
  const motivo=etapa==='leitura'&&caixa&&codigo==='403'?'a CAIXA não permite leitura automática por servidores (403). Importe a lista oficial no master (Mercados → Atualizar a lista oficial da Caixa)'
   :etapa==='leitura'?`a fonte não respondeu (${codigo})`:etapa==='formato'?'o arquivo veio num formato inesperado':`falha ao guardar (${codigo})`
  // Bloqueio esperado da CAIXA com importação recente pelo master: a lista está em dia, não é erro a mostrar.
  const importadaRecente=caixa&&codigo==='403'&&fonte.ultima_coleta&&Date.parse(fonte.ultima_coleta)>Date.now()-3*86400_000
  if(!importadaRecente)await banco('/rest/v1/mercados_fontes?id=eq.'+fonte.id,{method:'PATCH',body:JSON.stringify({erro:`Não foi possível atualizar: ${motivo}. Os anúncios anteriores foram mantidos.`})})
  return {fonte:fonte.id,erro:true,etapa,codigo}
 }
}

const ESQUEMA_MERCADOS=[
 `create table if not exists mercados_anuncios(modulo text not null,fonte text not null,chave text not null,titulo text not null,descricao text,uf text,cidade text,valor real,url text not null,modalidade text,data_fonte text,coletado_em text not null,primary key(modulo,fonte,chave))`,
 `create index if not exists mercados_anuncios_modulo on mercados_anuncios(modulo,uf,data_fonte desc)`,
 `create virtual table if not exists mercados_fts using fts5(titulo,descricao,cidade,content='mercados_anuncios',content_rowid='rowid',tokenize='unicode61 remove_diacritics 2')`,
 `create trigger if not exists mercados_ai after insert on mercados_anuncios begin insert into mercados_fts(rowid,titulo,descricao,cidade) values(new.rowid,new.titulo,new.descricao,new.cidade); end`,
 `create trigger if not exists mercados_ad after delete on mercados_anuncios begin insert into mercados_fts(mercados_fts,rowid,titulo,descricao,cidade) values('delete',old.rowid,old.titulo,old.descricao,old.cidade); end`,
 `create trigger if not exists mercados_au after update on mercados_anuncios when old.titulo is not new.titulo or old.descricao is not new.descricao or old.cidade is not new.cidade begin insert into mercados_fts(mercados_fts,rowid,titulo,descricao,cidade) values('delete',old.rowid,old.titulo,old.descricao,old.cidade); insert into mercados_fts(rowid,titulo,descricao,cidade) values(new.rowid,new.titulo,new.descricao,new.cidade); end`,
]
/** Colunas acrescentadas depois da primeira versão (SQLite não tem "add column if not exists"). */
const COLUNAS_NOVAS=[['tipo','text'],['avaliacao','real'],['desconto','real'],['financiamento','integer'],['hash','text']]
const preparados=new WeakSet()
export async function prepararMercados(turso){
 if(preparados.has(turso))return
 await turso.pipeline(ESQUEMA_MERCADOS.map(s=>[s]))
 const existentes=new Set((await turso.consultar('select name from pragma_table_info(?)',['mercados_anuncios'])).map(l=>l.name))
 const faltam=COLUNAS_NOVAS.filter(([c])=>!existentes.has(c)).map(([c,t])=>[`alter table mercados_anuncios add column ${c} ${t}`])
 if(faltam.length)await turso.pipeline(faltam)
 preparados.add(turso)
}

export const ORDENS={recentes:'data_fonte desc,coletado_em desc',menor_preco:'valor is null,valor asc',maior_preco:'valor is null,valor desc',maior_desconto:'desconto is null,desconto desc'}
export const TIPOS_VENDA={leilao:'%leil%',licitacao:'%licita%',venda:'%venda%'}
const numero=v=>{const n=Number(v);return Number.isFinite(n)&&n>0?n:null}

/** Somente o handler que confirmou a compra e a organização pode chamar esta busca. */
export async function buscarAnuncios(turso,{modulo,busca='',uf='',cidade='',tipo='',fonte='',venda='',precoMax=null,precoMin=null,descontoMin=null,financiamento=false,ordem='recentes',pagina=1,facetas=false}){
 await prepararMercados(turso)
 const onde=['modulo=?'],args=[modulo],q=consultaFts(busca)
 if(busca&&!q)throw erro('Informe uma palavra-chave')
 if(q){onde.push('rowid in(select rowid from mercados_fts where mercados_fts match ?)');args.push(q)}
 if(uf){onde.push('uf=?');args.push(uf)}
 if(cidade){onde.push('cidade like ?');args.push(`%${String(cidade).slice(0,60)}%`)}
 if(tipo){onde.push('tipo=?');args.push(String(tipo).slice(0,40))}
 if(fonte){onde.push('fonte=?');args.push(String(fonte).slice(0,80))}
 if(TIPOS_VENDA[venda]){onde.push('modalidade like ?');args.push(TIPOS_VENDA[venda])}
 if(numero(precoMin)){onde.push('valor>=?');args.push(numero(precoMin))}
 if(numero(precoMax)){onde.push('valor<=?');args.push(numero(precoMax))}
 if(numero(descontoMin)){onde.push('desconto>=?');args.push(Math.min(99,numero(descontoMin)))}
 if(numero(precoMin)&&numero(precoMax)&&numero(precoMin)>numero(precoMax))throw erro('O preço mínimo não pode ser maior que o máximo')
 if(financiamento)onde.push('financiamento=1')
 const ordenar=ORDENS[ordem]??ORDENS.recentes
 // Contagens dos filtros laterais (estados e tipos), só na primeira página: cada uma ignora o próprio filtro.
 const semFiltro=(campo)=>{const i=onde.findIndex(c=>c===campo+'=?');if(i<0)return[onde,args];const pos=onde.slice(0,i).filter(c=>c.includes('?')).length;return[onde.filter((_,k)=>k!==i),args.filter((_,k)=>k!==pos)]}
 const faceta=async(campo)=>{const[o,a]=semFiltro(campo);return (await turso.consultar(`select ${campo} v,count(*) n from mercados_anuncios where ${o.join(' and ')} and ${campo} is not null and ${campo}<>'' group by ${campo} order by n desc limit 40`,a)).map(x=>({valor:String(x.v),total:Number(x.n)}))}
 const extras=facetas&&pagina===1?Promise.all([faceta('uf'),faceta('tipo'),faceta('fonte')]):null
 const [conta,anuncios]=await Promise.all([turso.consultar('select count(*) n from mercados_anuncios where '+onde.join(' and '),args),turso.consultar('select modulo,fonte,chave,titulo,descricao,uf,cidade,valor,url,modalidade,data_fonte,coletado_em,tipo,avaliacao,desconto,financiamento from mercados_anuncios where '+onde.join(' and ')+` order by ${ordenar},fonte,chave limit 20 offset ?`,[...args,(pagina-1)*20])])
 const res={anuncios,total:Number(conta[0]?.n??0)}
 if(extras){const[ufs,tipos,fontes]=await extras;res.facetas={ufs,tipos,fontes}}
 return res
}

export const ehLeilao=(a)=>/leil[aã]o/i.test(a.modalidade??'')

/**
 * Importação da lista oficial da CAIXA feita pelo master: a CAIXA recusa downloads vindos de servidores de nuvem,
 * então o master baixa o arquivo no próprio navegador e o painel envia um estado por vez (texto já decodificado).
 * Atualiza imóveis (lista inteira) e leilões extrajudiciais (só as modalidades de leilão) desse estado.
 */
export async function importarCaixa(turso,banco,{uf,texto}){
 if(typeof texto!=='string'||texto.length>6_000_000)throw erro('Lista do estado ausente ou grande demais')
 const itens=anunciosCaixa(texto,uf),em=new Date().toISOString(),sufixo=uf.toLowerCase()
 await prepararMercados(turso)
 const alvos=[[{id:`caixa-${sufixo}`,modulo:'imoveis'},itens],[{id:`caixa-leilao-${sufixo}`,modulo:'leiloes-extrajudiciais'},itens.filter(ehLeilao)]]
 const resultado={uf,imoveis:itens.length,leiloes:alvos[1][1].length,gravados:0,removidos:0}
 for(const [fonte,lista] of alvos){
  const r=await gravarAnuncios(turso,fonte,lista,em);resultado.gravados+=r.gravados;resultado.removidos+=r.removidos
  await banco('/rest/v1/mercados_fontes?id=eq.'+fonte.id,{method:'PATCH',body:JSON.stringify({ultima_coleta:em,ultima_tentativa:em,erro:null,registros:lista.length})})
 }
 return resultado
}
