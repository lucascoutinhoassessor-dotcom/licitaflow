import {supabase} from './supabase'
export interface NotificacaoCentral {tipo:'aviso'|'mensagem';id:string;titulo:string;texto:string;data:string;link:string|null;ia:boolean;lida:boolean}
export interface ListaNotificacoes {itens:NotificacaoCentral[];total:number;naoLidas:number;consultadoEm?:number}
export const CHAVE_NOTIFICACOES=['aviso-leituras'] as const
export async function consultarNotificacoes(org:string,pagina=1,soNaoLidas=false):Promise<ListaNotificacoes>{
 const consultadoEm=Date.now()
 const {data,error}=await supabase.rpc('central_notificacoes',{p_org:org,p_pagina:pagina,p_so_nao_lidas:soNaoLidas})
 if(error)throw error
 if(!data||!Array.isArray(data.itens)||typeof data.total!=='number'||typeof data.naoLidas!=='number')throw Error('Resposta de notificações inválida')
 return {...data,consultadoEm} as ListaNotificacoes
}
export async function lerNotificacoes(org:string,itens:Pick<NotificacaoCentral,'tipo'|'id'>[],todas=false){
 const {error}=await supabase.rpc('central_notificacoes_ler',{p_org:org,p_itens:itens.map(({tipo,id})=>({tipo,id})),p_todas:todas})
 if(error)throw error
}
/** Aceita somente destinos do aplicativo, incluindo filtros na URL. */
export function destinoNotificacao(link:string|null){
 if(!link||!/^\/app(?:\/|\?|#|$)/.test(link)||link.includes('\\')||[...link].some(c=>c.charCodeAt(0)<=32))return null
 try{const u=new URL(link,'https://notificacoes.invalid');return u.origin==='https://notificacoes.invalid'?u.pathname+u.search+u.hash:null}catch{return null}
}
