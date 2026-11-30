export type RetanguloPdf = [number,number,number,number]
export const CORES_PDF=['#facc15','#4ade80','#fb7185','#38bdf8'] as const
export interface AnotacaoPdf {id:string;org_id:string;usuario_id:string;documento_chave:string;pagina:number;tipo:'grifo'|'area'|'nota';cor:string;texto:string;nota:string;retangulos:RetanguloPdf[];created_at?:string;updated_at?:string}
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
