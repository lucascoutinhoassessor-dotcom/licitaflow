import type {CompraPreco,HistoricoPrecos,ItemCatalogo} from './precos'
import {capacidadeDaUnidade,unidadeCurta,termoDeBusca,type MercadoItem} from './cotador'
export interface EvidenciaPreco {idCompra:string;item:number|null;descricao:string;unidade:string;quantidade:number|null;preco:number;data:string|null;orgao:string|null;uf:string|null;fornecedor:string|null;marca?:string|null;municipio?:string|null}
export interface EstudoPreco extends MercadoItem {metodo:'mediana-iqr-v1';amostra:number;excluidos:number;incompleto:boolean;catalogo_nome:string;periodo:{de:string;ate:string};q1:number;q3:number;dispersao:number;evidencias:EvidenciaPreco[];avisos:string[]}
const quantil=(v:number[],p:number)=>{const x=(v.length-1)*p,a=Math.floor(x),b=Math.ceil(x);return v[a]+(v[b]-v[a])*(x-a)}
const termos=(s:string)=>new Set(termoDeBusca(s,12).split(' ').filter(Boolean))
/** O catálogo sugere comparáveis. Sem correspondência textual, não escolhe o primeiro resultado. */
export function classificarCatalogo(descricao:string,candidatos:ItemCatalogo[]){const alvo=termos(descricao);return candidatos.map(c=>{const tokens=termos(c.nome+' '+c.classe);const comuns=[...alvo].filter(t=>[...tokens].some(k=>k===t||k.length>=4&&t.length>=4&&(k.startsWith(t)||t.startsWith(k)))).length;return {item:c,confianca:comuns/Math.max(1,Math.min(alvo.size,tokens.size))}}).filter(c=>c.confianca>=.5).sort((a,b)=>b.confianca-a.confianca)}
/** Compara a mesma unidade; nunca converte caixa, kit ou serviço para unidade por suposição. */
/** Os mais frequentes de uma lista de nomes (marcas, fornecedores). */
function maisFrequentes(nomes:(string|null|undefined)[],n=5){const m=new Map<string,number>();for(const x of nomes){const k=String(x??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();if(k&&k!=='NULL'&&k!=='NAO INFORMADA')m.set(k,(m.get(k)??0)+1)}return [...m.entries()].map(([nome,q])=>({nome,n:q})).sort((a,b)=>b.n-a.n).slice(0,n)}
/** Mesma embalagem: quando o item diz o conteúdo (ex.: bobina 5000) e a compra também, eles precisam ser iguais. */
const mesmaEmbalagem=(cap:number|null,c:CompraPreco)=>!cap||!c.capacidade||Math.abs(c.capacidade-cap)<1e-6
export function estudarPrecos(h:HistoricoPrecos,item:{unidade:string|null;descricao:string;catalogo_nome?:string|null},periodo:{de:string;ate:string},opcoes:{base?:'item_exato'|'familia';codigo_item?:number|null}={}):EstudoPreco|null {
 const unidade=unidadeCurta(item.unidade);if(!unidade)return null
 const cap=capacidadeDaUnidade(item.unidade)
 const porCompra=new Map<string,CompraPreco>()
 for(const c of h.compras){if(unidadeCurta(c.unidade)!==unidade||!mesmaEmbalagem(cap,c)||!Number.isFinite(c.preco)||c.preco<=0)continue;const data=c.data??c.dataCompra;if(!data||data.slice(0,10)<periodo.de||data.slice(0,10)>periodo.ate)continue;porCompra.set(`${c.idCompra}:${c.numeroItem??''}:${c.cnpj??''}`,c)}
 const todas=[...porCompra.values()].sort((a,b)=>a.preco-b.preco);if(!todas.length)return null
 const valores=todas.map(c=>c.preco),q1=quantil(valores,.25),q3=quantil(valores,.75),iqr=q3-q1
 const amostra=todas.length>=5&&iqr>0?todas.filter(c=>c.preco>=Math.max(0,q1-1.5*iqr)&&c.preco<=q3+1.5*iqr):todas
 const vs=amostra.map(c=>c.preco),mediana=quantil(vs,.5),avisos:string[]=[]
 if(amostra.length<3)avisos.push('Amostra pequena: menos de três compras comparáveis.')
 if(h.incompleto)avisos.push('A fonte retornou uma consulta parcial. A amostra não representa todas as compras do período.')
 if((q3-q1)/mediana>.5)avisos.push('Grande variação entre os preços. Confira especificações, quantidade, local de entrega e condições de cada compra.')
 const base=opcoes.base??(h.exato?'item_exato':'familia')
 avisos.push(base==='item_exato'?'Compras do mesmo item do catálogo informado no edital, na mesma unidade. Confira nas evidências quantidade, frete e condições comerciais.':'Compras da mesma família do catálogo e unidade. Itens da família podem ter especificações diferentes: confira as evidências antes de usar a referência.')
 return {metodo:'mediana-iqr-v1',base,codigo_item:opcoes.codigo_item??null,marcas:maisFrequentes(amostra.map(c=>c.marca)),fornecedores:maisFrequentes(amostra.map(c=>c.fornecedor)),unidade,n:amostra.length,amostra:amostra.length,minimo:vs[0],maximo:vs.at(-1)!,media:vs.reduce((s,v)=>s+v,0)/vs.length,mediana,q1,q3,dispersao:(q3-q1)/mediana,excluidos:todas.length-amostra.length,incompleto:h.incompleto,catalogo_nome:item.catalogo_nome??'',consultado_em:new Date().toISOString(),outra_unidade:false,periodo,evidencias:amostra.slice(0,30).map(c=>({idCompra:c.idCompra,item:c.numeroItem,descricao:c.descricao.slice(0,400),unidade:c.unidade,quantidade:c.quantidade,preco:c.preco,data:c.data??c.dataCompra,orgao:c.orgao,uf:c.uf,fornecedor:c.fornecedor,marca:c.marca,municipio:c.municipio})),avisos}
}
