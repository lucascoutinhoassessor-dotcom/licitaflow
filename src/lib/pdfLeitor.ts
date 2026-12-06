export type RetanguloPdf = [number,number,number,number]
export const CORES_PDF=['#facc15','#4ade80','#fb7185','#38bdf8','#ef4444','#111827','#2563eb'] as const
/** Cores de marca-texto (transparentes) e de caneta/texto (sólidas). */
export const CORES_GRIFO=['#facc15','#4ade80','#fb7185','#38bdf8'] as const
export const CORES_CANETA=['#ef4444','#111827','#2563eb','#4ade80'] as const
export const NOMES_COR:Record<string,string>={'#facc15':'Amarelo','#4ade80':'Verde','#fb7185':'Rosa','#38bdf8':'Azul claro','#ef4444':'Vermelho','#111827':'Preto','#2563eb':'Azul'}
export type TipoAnotacaoPdf='grifo'|'area'|'nota'|'texto'|'desenho'|'imagem'
export interface AnotacaoPdf {id:string;org_id:string;usuario_id:string;documento_chave:string;pagina:number;tipo:TipoAnotacaoPdf;cor:string;texto:string;nota:string;retangulos:RetanguloPdf[];
 /** Traços da caneta em coordenadas do PDF: cada traço é [x1,y1,x2,y2,...]. */
 tracos?:number[][];
 /** Imagem inserida (data URL PNG/JPEG, já reduzida). */
 imagem?:string|null;created_at?:string;updated_at?:string}
/** Tamanho da letra do texto livre, em pontos do PDF. */
export const TAMANHO_TEXTO_PDF=11
/** Caixa do texto livre a partir do ponto clicado (canto superior esquerdo, em coordenadas do PDF). */
export function caixaTexto(x:number,y:number,texto:string):RetanguloPdf{
 const linhas=texto.split('\n'),maior=Math.max(1,...linhas.map(l=>l.length))
 const w=Math.min(500,Math.max(30,maior*TAMANHO_TEXTO_PDF*.55)),h=Math.max(1,linhas.length)*TAMANHO_TEXTO_PDF*1.3
 return [x,y-h,x+w,y]
}
/** Traço com pontos muito próximos removidos (até 1500 pontos) e a caixa que o contém. */
export function simplificarTraco(pontos:[number,number][],minimo=1.2):{traco:number[];caixa:RetanguloPdf}|null{
 const saida:[number,number][]=[]
 for(const p of pontos){if(!p.every(Number.isFinite))continue;const u=saida[saida.length-1];if(!u||Math.hypot(p[0]-u[0],p[1]-u[1])>=minimo)saida.push(p);if(saida.length>=1500)break}
 if(saida.length<2)return null
 const xs=saida.map(p=>p[0]),ys=saida.map(p=>p[1]),f=3
 return {traco:saida.flat().map(n=>Math.round(n*100)/100),caixa:[Math.min(...xs)-f,Math.min(...ys)-f,Math.max(...xs)+f,Math.max(...ys)+f]}
}
export function validosTracos(t:unknown):t is number[][]{return Array.isArray(t)&&t.length<=20&&t.every(x=>Array.isArray(x)&&x.length>=4&&x.length<=3000&&x.length%2===0&&x.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1e6))}
export const IMAGEM_PDF_OK=/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/
export interface ViewportPdf {width:number;height:number;convertToPdfPoint:(x:number,y:number)=>number[];convertToViewportPoint:(x:number,y:number)=>number[]}
export function retanguloPdf(p:ViewportPdf,x:number,y:number,x2:number,y2:number):RetanguloPdf {
 const a=p.convertToPdfPoint(x,y),b=p.convertToPdfPoint(x2,y2)
 return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])]
}
export function retanguloTela(p:ViewportPdf,r:RetanguloPdf){const a=[...p.convertToViewportPoint(r[0],r[1]),...p.convertToViewportPoint(r[2],r[3])];return {left:Math.min(a[0],a[2]),top:Math.min(a[1],a[3]),width:Math.abs(a[2]-a[0]),height:Math.abs(a[3]-a[1])}}
export function validosRetangulos(rs:RetanguloPdf[]){return rs.length<=100&&rs.every(r=>r.length===4&&r.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e6)&&r[2]>r[0]&&r[3]>r[1])}
export async function chaveDocumento(origem:string,fingerprint:string){const b=new TextEncoder().encode(origem+'|'+fingerprint);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).map(n=>n.toString(16).padStart(2,'0')).join('')}
export function textoNormalizado(texto:string){return texto.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR')}
export interface OcorrenciaPdf {pagina:number;inicio:number;fim:number}
/** Retorna offsets do texto original, inclusive quando há acentos ou caracteres combinados. */
export function ocorrenciasTexto(texto:string,termo:string,pagina:number):OcorrenciaPdf[]{
 const q=textoNormalizado(termo.trim());if(!q)return []
 let normal='';const mapa:number[]=[]
 for(let i=0;i<texto.length;){const c=String.fromCodePoint(texto.codePointAt(i)!),n=textoNormalizado(c);for(let k=0;k<n.length;k++)mapa.push(i);normal+=n;i+=c.length}
 const r:OcorrenciaPdf[]=[];let pos=0
 while((pos=normal.indexOf(q,pos))>=0){const fim=mapa[pos+q.length-1];r.push({pagina,inicio:mapa[pos],fim:fim+String.fromCodePoint(texto.codePointAt(fim)!).length});pos+=Math.max(1,q.length);if(r.length>=10000)break}
 return r
}
export function paginaValida(n:number,total:number){return Math.max(1,Math.min(total,Number.isFinite(n)?Math.round(n):1))}
export function baixarBlob(blob:Blob,nome:string){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=nome;a.click();setTimeout(()=>URL.revokeObjectURL(u),10000)}
