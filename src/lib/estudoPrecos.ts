import type {CompraPreco,HistoricoPrecos,ItemCatalogo} from './precos'
import {capacidadeDaUnidade,unidadeCurta,unidadeEmbalagem,termoDeBusca,METODO_COMPARAVEIS,type MercadoItem} from './cotador'

export interface EvidenciaPreco {
 idCompra:string;item:number|null;descricao:string;unidade:string;quantidade:number|null;preco:number;data:string|null;orgao:string|null;uf:string|null;fornecedor:string|null;marca?:string|null;municipio?:string|null
 /** 0 a 1: quanto a descrição da compra bate com a do item (palavras e especificações). */
 aderencia?:number
 /** Peso da compra na referência (aderência, recência, quantidade parecida e mesma UF do órgão). */
 peso?:number
}
/** Recorte da amostra com ao menos 3 compras: mesma UF do órgão, quantidade parecida ou últimos 6 meses. */
export interface RecortePreco {n:number;mediana:number;rotulo:string}
export interface EstudoPreco extends MercadoItem {
 metodo:typeof METODO_COMPARAVEIS;amostra:number;compras_distintas:number;excluidos:number;incompleto:boolean;catalogo_nome:string;periodo:{de:string;ate:string};q1:number;q3:number;dispersao:number;evidencias:EvidenciaPreco[];avisos:string[]
}

const quantil=(v:number[],p:number)=>{const x=(v.length-1)*p,a=Math.floor(x),b=Math.ceil(x);return v[a]+(v[b]-v[a])*(x-a)}
const sem=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase()
const termos=(s:string)=>new Set(termoDeBusca(s,12).split(' ').filter(Boolean))
const r2=(v:number)=>Math.round(v*100)/100
const r3=(v:number)=>Math.round(v*1000)/1000

/** O catálogo sugere comparáveis. Sem correspondência textual, não escolhe o primeiro resultado. */
export function classificarCatalogo(descricao:string,candidatos:ItemCatalogo[]){const alvo=termos(descricao);return candidatos.map(c=>{const tokens=termos(c.nome+' '+c.classe);const comuns=[...alvo].filter(t=>[...tokens].some(k=>k===t||k.length>=4&&t.length>=4&&(k.startsWith(t)||t.startsWith(k)))).length;return {item:c,confianca:comuns/Math.max(1,Math.min(alvo.size,tokens.size))}}).filter(c=>c.confianca>=.5).sort((a,b)=>b.confianca-a.confianca)}

/** Os mais frequentes de uma lista de nomes (marcas, fornecedores). */
function maisFrequentes(nomes:(string|null|undefined)[],n=5){const m=new Map<string,number>();for(const x of nomes){const k=String(x??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();if(k&&k!=='NULL'&&k!=='NAO INFORMADA')m.set(k,(m.get(k)??0)+1)}return [...m.entries()].map(([nome,q])=>({nome,n:q})).sort((a,b)=>b.n-a.n).slice(0,n)}
/** Havendo capacidade conhecida, não junta com embalagem de conteúdo diferente ou desconhecido. */
const mesmaEmbalagem=(unidade:string|null,cap:number|null,c:CompraPreco)=>{
 if(!unidadeEmbalagem(c.unidade))return true
 const capacidade=c.capacidade&&c.capacidade>0?c.capacidade:capacidadeDaUnidade(c.unidade)
 if(cap==null||capacidade==null||Math.abs(capacidade-cap)>=1e-6)return false
 const item=especificacoes(unidade??''),compra=especificacoes(`${c.unidade} ${capacidade} ${c.medida??''}`)
 return item.size===compra.size&&[...item].every(([g,v])=>{
  const u=compra.get(g)
  return u?.size===v.size&&[...v].every(x=>u.has(x))
 })
}

// ---------- Especificações: medidas e características que mudam o preço ----------

/** Unidade de medida escrita na descrição → grandeza e fator para a unidade base (g, mL, mm, W, V, GB...). */
const MEDIDAS:Record<string,[string,number]>={
 mg:['massa',.001],g:['massa',1],gr:['massa',1],grs:['massa',1],gramas:['massa',1],kg:['massa',1000],mcg:['massa',.000001],
 ml:['volume',1],l:['volume',1000],lt:['volume',1000],litro:['volume',1000],litros:['volume',1000],
 mm:['comprimento',1],cm:['comprimento',10],m:['comprimento',1000],mt:['comprimento',1000],metros:['comprimento',1000],
 mm2:['secao',1],'mm²':['secao',1],
 w:['potencia',1],kw:['potencia',1000],v:['tensao',1],kv:['tensao',1000],mah:['carga',1],
 gb:['memoria',1],tb:['memoria',1024],mb:['memoria',1/1024],ghz:['frequencia',1000],mhz:['frequencia',1],
 btu:['refrigeracao',1],btus:['refrigeracao',1],hp:['motor',1],cv:['motor',1],pol:['polegada',1],polegadas:['polegada',1],
 fls:['folhas',1],folhas:['folhas',1],'%':['percentual',1],
}
export type Especificacoes=Map<string,Set<number>>

/** Medidas citadas na descrição, por grandeza: "papel A4 75g/m2, resma 500 folhas" → formato A4, massa 75, folhas 500. */
export function especificacoes(texto:string):Especificacoes{
 const t=sem(texto).replace(/(\d),(\d)/g,'$1.$2'),saida:Especificacoes=new Map()
 const por=(g:string,v:number)=>{if(!Number.isFinite(v)||v<=0)return;const s=saida.get(g)??new Set<number>();s.add(Math.round(v*1e6)/1e6);saida.set(g,s)}
 for(const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(mm2|mm²|mah|mcg|mg|kg|gr?s?|gramas|ml|lt|litros?|l|mm|cm|mt|metros|m|kw|w|kv|v|gb|tb|mb|ghz|mhz|btus?|hp|cv|pol(?:egadas)?|fls|folhas|%)(?![a-z0-9])/g)){const [g,f]=MEDIDAS[m[2]]??[];if(g)por(g,Number(m[1])*f!)}
 for(const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(?:"|''|”)/g))por('polegada',Number(m[1]))
 for(const m of t.matchAll(/\b(a[0-6])\b/g))por('formato',Number(m[1].slice(1)))
 for(const m of t.matchAll(/\bcat\.?\s*(\d[ae]?)\b/g))por('categoria',Number.parseInt(m[1]))
 for(const m of t.matchAll(/\bcore\s*i([3579])\b|\bi([3579])[\s-]/g))por('processador',Number(m[1]??m[2]))
 for(const m of t.matchAll(/\bddr\s*([2-5])\b/g))por('ddr',Number(m[1]))
 return saida
}

/** Grandeza em que item e compra citam medidas sem nenhum valor em comum (ex.: 75 g × 90 g). */
export function especificacaoDivergente(item:Especificacoes,compra:Especificacoes):string|null{
 for(const [g,valores] of item){const outra=compra.get(g);if(outra?.size&&![...valores].some(v=>outra.has(v)))return g}
 return null
}

/**
 * Aderência de 0 a 1 entre o item e a descrição da compra: as primeiras palavras do item (o que ele é) e as medidas
 * que os dois citam. Medida igual soma; medida diferente zera (a compra é de outro produto).
 */
export function aderenciaDescricao(itemDescricao:string,compraTexto:string,specItem=especificacoes(itemDescricao)):number{
 const alvo=[...termos(itemDescricao)].slice(0,8),texto=termos(compraTexto)
 const tem=(p:string)=>texto.has(p)||p.length>=4&&[...texto].some(k=>k.length>=4&&(k.startsWith(p)||p.startsWith(k)))
 const palavras=alvo.length?alvo.filter(tem).length/alvo.length:0
 if(!specItem.size)return r3(palavras)
 const specCompra=especificacoes(compraTexto)
 if(especificacaoDivergente(specItem,specCompra))return 0
 let iguais=0,citadas=0
 for(const [g,valores] of specItem){const outra=specCompra.get(g);if(!outra?.size)continue;citadas++;if([...valores].some(v=>outra.has(v)))iguais++}
 // Medida que a compra não cita fica neutra (meio ponto): muitas compras do painel descrevem pouco.
 const medidas=(iguais+(specItem.size-citadas)*.5)/specItem.size
 return r3(palavras*.6+medidas*.4)
}

// ---------- Pesos e quantis ponderados ----------

const DIA=864e5
/** Peso da compra: aderência, recência (meia-vida de 18 meses), quantidade parecida e mesma UF do órgão. */
export function pesoCompra({aderencia,data,ate,quantidade,quantidadeItem,uf,ufOrgao}:{aderencia:number;data:string|null;ate:string;quantidade:number|null;quantidadeItem?:number|null;uf:string|null;ufOrgao?:string|null}){
 const dias=data?Math.max(0,(Date.parse(ate)-Date.parse(data.slice(0,10)))/DIA):365
 const recencia=Math.pow(.5,dias/540)
 let escala=1
 if(quantidade&&quantidadeItem&&quantidade>0&&quantidadeItem>0){const r=Math.abs(Math.log(quantidade/quantidadeItem));escala=r<=Math.log(3)?1:Math.max(.35,1-(r-Math.log(3))/Math.log(100))}
 const regiao=ufOrgao&&uf&&uf.toUpperCase()===ufOrgao.toUpperCase()?1.25:1
 return r3((.2+aderencia)*recencia*escala*regiao)
}

/** Quantil empírico ponderado: agrupar o mesmo preço torna o resultado invariável à divisão de seu peso. */
export function quantilPonderado(pares:[number,number][],p:number):number{
 const porPreco=new Map<number,number>()
 for(const [x,w] of pares)if(Number.isFinite(x)&&Number.isFinite(w)&&w>0)porPreco.set(x,(porPreco.get(x)??0)+w)
 const v=[...porPreco.entries()].sort((a,b)=>a[0]-b[0])
 if(!v.length)return NaN
 const total=v.reduce((s,[,w])=>s+w,0)
 const corte=p*total
 const margem=total*1e-12
 let acum=0
 for(let k=0;k<v.length;k++){
  acum+=v[k][1]
  if(acum>corte+margem)return v[k][0]
  if(Math.abs(acum-corte)<=margem)return (v[k][0]+(v[k+1]?.[0]??v[k][0]))/2
 }
 return v.at(-1)![0]
}

// ---------- Estudo ----------

export interface OpcoesEstudo {
 base?:'item_exato'|'familia';codigo_item?:number|null
 /** Quantidade do item no edital: compras de escala parecida pesam mais. */
 quantidade?:number|null
 /** UF do órgão comprador: compras na mesma UF pesam mais e ganham recorte próprio. */
 uf?:string|null
}

export function estudarPrecos(h:HistoricoPrecos,item:{unidade:string|null;descricao:string;catalogo_nome?:string|null;quantidade?:number|null},periodo:{de:string;ate:string},opcoes:OpcoesEstudo={}):EstudoPreco|null {
 const unidade=unidadeCurta(item.unidade);if(!unidade)return null
 const cap=capacidadeDaUnidade(item.unidade)
 const porCompra=new Map<string,CompraPreco>()
 for(const c of h.compras){if(!c.idCompra||unidadeCurta(c.unidade)!==unidade||!mesmaEmbalagem(item.unidade,cap,c)||!Number.isFinite(c.preco)||c.preco<=0)continue;const data=c.data??c.dataCompra;if(!data||data.slice(0,10)<periodo.de||data.slice(0,10)>periodo.ate)continue;porCompra.set(`${c.idCompra}:${c.numeroItem??''}:${c.cnpj??''}`,c)}
 const todas=[...porCompra.values()];if(!todas.length)return null
 const base=opcoes.base??(h.exato?'item_exato':'familia')
 const quantidadeItem=opcoes.quantidade??item.quantidade??null
 const specItem=especificacoes(item.descricao)

 // 1. Aderência de cada compra; o mesmo código do catálogo já garante o produto (piso de 0,6).
 const avaliadas=todas.map(c=>{const texto=`${c.descricao} ${c.detalhe??''}`,divergente=specItem.size>0&&!!especificacaoDivergente(specItem,especificacoes(texto));let a=divergente?0:aderenciaDescricao(item.descricao,texto,specItem);if(base==='item_exato'&&!divergente)a=Math.max(a,.6);return {c,a,divergente}})
 const naoDivergentes=avaliadas.filter(x=>!x.divergente),divergentes=avaliadas.length-naoDivergentes.length
 const fortes=naoDivergentes.filter(x=>x.a>=.5)
 const avisos:string[]=[]
 let escolhidas=fortes
 if(!escolhidas.length)return null
 const menosAderentes=naoDivergentes.length-escolhidas.length

 // 2. Múltiplas linhas do mesmo certame dividem seu peso; o total não excede a melhor linha.
 const equilibrar=(linhas:typeof escolhidas,ponderar=true)=>{
  const pesos=linhas.map(x=>({...x,peso:ponderar?pesoCompra({aderencia:x.a,data:x.c.data??x.c.dataCompra,ate:periodo.ate,quantidade:x.c.quantidade,quantidadeItem,uf:x.c.uf,ufOrgao:opcoes.uf}):1}))
  const porCertame=new Map<string,{total:number;melhor:number}>()
  for(const x of pesos){
   const atual=porCertame.get(x.c.idCompra)??{total:0,melhor:0}
   porCertame.set(x.c.idCompra,{total:atual.total+x.peso,melhor:Math.max(atual.melhor,x.peso)})
  }
  return pesos.map(x=>{const p=porCertame.get(x.c.idCompra)!;return {...x,peso:p.total>0?x.peso*p.melhor/p.total:0}})
 }
 const paresDe=(linhas:ReturnType<typeof equilibrar>)=>linhas.map(x=>[x.c.preco,x.peso] as [number,number])
 escolhidas=[...escolhidas].sort((x,y)=>x.c.preco-y.c.preco)
 // Para detectar outliers, cada certame vale um voto, sem favorecer UF, prazo ou escala.
 const brutos=paresDe(equilibrar(escolhidas,false)),q1b=quantilPonderado(brutos,.25),q3b=quantilPonderado(brutos,.75),iqr=q3b-q1b
 const amostra=new Set(escolhidas.map(x=>x.c.idCompra)).size>=5&&iqr>0?escolhidas.filter(x=>x.c.preco>=Math.max(0,q1b-1.5*iqr)&&x.c.preco<=q3b+1.5*iqr):escolhidas
 const compras_distintas=new Set(amostra.map(x=>x.c.idCompra)).size
 const vs=amostra.map(x=>x.c.preco),mediana=quantil(vs,.5),q1=quantil(vs,.25),q3=quantil(vs,.75)

 // 3. Referência histórica ponderada, sem amplificar certames com mais registros.
 const pesados=equilibrar(amostra)
 const pares=paresDe(pesados)
 const referencia=quantilPonderado(pares,.5),p25=quantilPonderado(pares,.25),p75=quantilPonderado(pares,.75)
 if(!Number.isFinite(referencia)||referencia<=0)return null

 // 4. Recortes que o usuário reconhece: mesma UF do órgão, quantidade parecida e últimos 6 meses.
 const recorte=(lista:typeof pesados,rotulo:string):RecortePreco|undefined=>lista.length>=3?{n:lista.length,mediana:r2(quantil(lista.map(x=>x.c.preco).sort((a,b)=>a-b),.5)),rotulo}:undefined
 const seisMeses=new Date(Date.parse(periodo.ate)-182*DIA).toISOString().slice(0,10)
 const recortes={
  uf:opcoes.uf?recorte(pesados.filter(x=>x.c.uf?.toUpperCase()===opcoes.uf!.toUpperCase()),`Compras em ${opcoes.uf.toUpperCase()}`):undefined,
  quantidade:quantidadeItem?recorte(pesados.filter(x=>x.c.quantidade&&x.c.quantidade>=quantidadeItem/3&&x.c.quantidade<=quantidadeItem*3),'Quantidade parecida com a do edital'):undefined,
  recentes:recorte(pesados.filter(x=>String(x.c.data??x.c.dataCompra).slice(0,10)>=seisMeses),'Últimos 6 meses'),
 }

 // 5. Confiança da referência.
 const pesoTotal=pesados.reduce((s,x)=>s+x.peso,0)
 const aderenciaMedia=r3(pesados.reduce((s,x)=>s+x.a*x.peso,0)/pesoTotal),dispersao=(p75-p25)/referencia
 const pontos=(compras_distintas>=8?2:compras_distintas>=3?1:0)+(base==='item_exato'?2:aderenciaMedia>=.6?1:0)+(dispersao<=.35?1:0)-(h.incompleto?1:0)
 const confianca:EstudoPreco['confianca']=pontos>=5?'alta':pontos>=3?'media':'baixa'

 if(compras_distintas<3)avisos.push('Amostra pequena: menos de três compras distintas comparáveis. O estudo não sugere preço.')
 if(h.incompleto)avisos.push('A fonte retornou uma consulta parcial. A amostra não representa todas as compras do período.')
 if(dispersao>.5)avisos.push('Grande variação entre os preços. Confira especificações, quantidade, local de entrega e condições de cada compra.')
 if(divergentes)avisos.push(`${divergentes} compra(s) com medida diferente da do item (ex.: gramatura, volume, potência) ficaram fora do estudo.`)
 avisos.push(base==='item_exato'?'Compras do mesmo item do catálogo informado no edital, na mesma unidade. Confira nas evidências quantidade, frete e condições comerciais.':'Compras da mesma família do catálogo e unidade, priorizando as de descrição parecida com a do item. Confira as evidências antes de usar a referência.')

 const ordenadas=[...pesados].sort((a,b)=>b.peso-a.peso)
 return {
  metodo:METODO_COMPARAVEIS,compras_distintas,base,codigo_item:opcoes.codigo_item??null,
  marcas:maisFrequentes(amostra.map(x=>x.c.marca)),fornecedores:maisFrequentes(amostra.map(x=>x.c.fornecedor)),
  unidade,n:amostra.length,amostra:amostra.length,minimo:vs[0],maximo:vs.at(-1)!,media:vs.reduce((s,v)=>s+v,0)/vs.length,mediana,q1,q3,dispersao,
  referencia:r2(referencia),p25:r2(p25),p75:r2(p75),recortes:Object.fromEntries(Object.entries(recortes).filter(([,v])=>v)),
  confianca,aderencia_media:aderenciaMedia,divergentes,menos_aderentes:menosAderentes,
  distribuicao:pares.map(([preco,peso])=>[r2(preco),peso] as [number,number]),
  excluidos:escolhidas.length-amostra.length,incompleto:h.incompleto,catalogo_nome:item.catalogo_nome??'',consultado_em:new Date().toISOString(),outra_unidade:false,periodo,
  evidencias:ordenadas.slice(0,40).map(({c,a,peso})=>({idCompra:c.idCompra,item:c.numeroItem,descricao:c.descricao.slice(0,400),unidade:c.unidade,quantidade:c.quantidade,preco:c.preco,data:c.data??c.dataCompra,orgao:c.orgao,uf:c.uf,fornecedor:c.fornecedor,marca:c.marca,municipio:c.municipio,aderencia:a,peso})),
  avisos,
 }
}
