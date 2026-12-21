import type { AssistenteCentral, ConfigAssistente, FerramentaCentral } from './centralAssistentes'
import { criarRascunhoAssistenteCentral } from './centralConfiguracaoPadrao'

/** A política existente de memória só aceita essas consultas públicas por padrão. */
const LEITURAS_PUBLICAS = ['oportunidades','precos','pca'] as const
type LeituraPublica = (typeof LEITURAS_PUBLICAS)[number]
type PerfilTextual = Pick<ConfigAssistente,'nome'|'personalidade'|'instrucoes'>
type Escopo = { orgId:string; empresaId:string; planoId:string }
type Ficha = Pick<AssistenteCentral,'org_id'|'empresa_id'> & ConfigAssistente

/**
 * Entrada INTERNA: apenas resultados de autenticação/autorização do servidor.
 * Este módulo puro não valida JWT e jamais deve receber estados do corpo da requisição.
 */
export type ContextoProvisionamentoCentral = {
  escopo: Escopo
  identidade?: { usuarioId:string; papel:'master'|'cliente'; sessaoConfirmada:boolean; empresaAutorizada:boolean; perfilAutorizado:boolean; escopo:Escopo }
  politica?: {
    escopo:Escopo; confirmada:boolean; limiteDiario:number
    leituraNoPlano:Partial<Record<FerramentaCentral,boolean>>
    leituraNaEmpresa:Partial<Record<FerramentaCentral,boolean>>
    leituraNoRuntime:Partial<Record<FerramentaCentral,boolean>>
  }
  configuracao:
    { estado:'indisponivel' } |
    { estado:'ausente_confirmada' } |
    { estado:'existente'; ficha:Ficha }
}

type Composicao =
  { estado:'bloqueado'; motivo:'escopo'|'sessao'|'politica'|'configuracao'; } |
  {
    estado:'padrao_virtual'|'personalizado'
    perfil:PerfilTextual
    limiteDiarioConfirmado:number
    leiturasPublicasConfirmadas:LeituraPublica[]
    /** Intenção não executável, somente para criação versionada por adaptador Master. */
    rascunhoPrimeiraConfiguracao:ConfigAssistente|null
  }

const chave = (v:unknown) => typeof v==='string' && v.trim().length>0
const mesmoEscopo = (a:Escopo|undefined,b:Escopo) => !!a&&a.orgId===b.orgId&&a.empresaId===b.empresaId&&a.planoId===b.planoId
const cotaValida = (n:unknown) => typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=60
const confirmaLeitura = (m:Readonly<Record<string,unknown>>|undefined,f:LeituraPublica) => !!m&&Object.prototype.hasOwnProperty.call(m,f)&&m[f]===true

/**
 * Computa o perfil na leitura, sem INSERT, conexão ou efeito no runtime.
 * O resultado de pré-configuração não concede ferramenta, vínculo, credencial,
 * envio, modo de execução, proativa nem sessão. Runtime deve reautorizar cada uso.
 */
export function comporProvisionamentoCentral(ctx:ContextoProvisionamentoCentral):Composicao {
  const {escopo,identidade,politica,configuracao}=ctx
  if(!escopo||![escopo.orgId,escopo.empresaId,escopo.planoId].every(chave))return {estado:'bloqueado',motivo:'escopo'}
  if(!identidade||!chave(identidade.usuarioId)||identidade.sessaoConfirmada!==true||identidade.empresaAutorizada!==true||identidade.perfilAutorizado!==true||
      (identidade.papel!=='master'&&identidade.papel!=='cliente')||!mesmoEscopo(identidade.escopo,escopo))return {estado:'bloqueado',motivo:'sessao'}
  if(!politica||politica.confirmada!==true||!mesmoEscopo(politica.escopo,escopo)||!cotaValida(politica.limiteDiario))return {estado:'bloqueado',motivo:'politica'}

  if(configuracao?.estado!=='ausente_confirmada'&&configuracao?.estado!=='existente')return {estado:'bloqueado',motivo:'configuracao'}
  const novo=configuracao.estado==='ausente_confirmada'
  const existente=configuracao.estado==='existente'?configuracao.ficha:null
  if(!novo&&(!existente||existente.org_id!==escopo.orgId||existente.empresa_id!==escopo.empresaId||
      !Number.isSafeInteger(existente.versao)||existente.versao<1||!cotaValida(existente.limite_diario)||
      existente.limite_diario===0||!Array.isArray(existente.ferramentas)))return {estado:'bloqueado',motivo:'configuracao'}

  const padrao=criarRascunhoAssistenteCentral()
  // Campos nulos/vazios de uma configuração real continuam como foram armazenados.
  const {nome,personalidade,instrucoes}=existente??padrao
  const perfil={nome,personalidade,instrucoes}
  const limiteDiarioConfirmado=Math.min(existente?.limite_diario??padrao.limite_diario,politica.limiteDiario)
  const leiturasPublicasConfirmadas=limiteDiarioConfirmado>0?LEITURAS_PUBLICAS.filter(f=>
    (!existente||existente.ferramentas.includes(f))&&confirmaLeitura(politica.leituraNoPlano,f)&&
      confirmaLeitura(politica.leituraNaEmpresa,f)&&confirmaLeitura(politica.leituraNoRuntime,f),
  ):[]
  return {
    estado:novo?'padrao_virtual':'personalizado', perfil, limiteDiarioConfirmado, leiturasPublicasConfirmadas,
    rascunhoPrimeiraConfiguracao:novo&&identidade.papel==='master'&&limiteDiarioConfirmado>0
      ? {...padrao,...perfil,limite_diario:limiteDiarioConfirmado,ferramentas:[...leiturasPublicasConfirmadas]}:null,
  }
}
