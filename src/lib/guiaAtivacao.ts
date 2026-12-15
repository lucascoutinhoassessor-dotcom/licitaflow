import { CATALOGO_MODULOS, estadoDe, type Estados, type EstadoModulo } from './modulos'
import { CATALOGO_RECURSOS, estadoRecurso } from './recursos'
import { CATALOGO_FILTROS, estadoFiltro } from './filtrosLiberacao'
import { NAV_PRINCIPAL } from './navegacao'

export interface FuncaoAtivacao { id:string; nome:string; grupo:string; estado:EstadoModulo; tutorial:string }
export const TUTORIAL_LIBERACAO = 'liberar-funcionalidades'
export function tutorialDaFuncao(texto:string) {
  const t=texto.toLowerCase()
  if (/sentinela|vigia/.test(t)) return 'sentinela-retomar-leitura'
  if (/preg.o ao vivo|disputa/.test(t)) return 'pregao-conectar-portal'
  if (/pdf|financeiro|contratos/.test(t)) return 'pdf-contratos-financeiro'
  if (/hist.rico|pre.o/.test(t)) return 'historico-precos'
  if (/an.lise|mercado|contrata..es/.test(t)) return 'analise-mercado'
  if (/jur.dico|minuta/.test(t)) return 'minutas-juridicas'
  if (/document|certid/.test(t)) return 'documentos-validade'
  if (/prazo|agenda/.test(t)) return 'agenda-prazos'
  if (/process|tarefa/.test(t)) return 'funil-processos'
  if (/ia|agentes/.test(t)) return 'configurar-ia'
  if (/oportunidade|filtro/.test(t)) return 'buscar-oportunidades'
  return TUTORIAL_LIBERACAO
}
const AREAS:Record<string,string> = {
  'Oportunidades':'/app/oportunidades', 'Processos':'/app/processos', 'Análise de mercado':'/app/analise-mercado',
  'Análise de empresas':'/app/analise-empresas', 'Histórico de preços':'/app/historico-precos',
  'Agentes de IA':'/app/agentes', 'Planilhas':'/app/planilhas', 'Financeiro':'/app/financeiro', 'Contratos':'/app/contratos',
}
function estadoNaArea(estados:Estados, id:string, tela:string):EstadoModulo {
  const e=estadoRecurso(estados,id)
  const pai=AREAS[tela] ? estadoDe(estados,AREAS[tela]) : 'liberado'
  return e==='liberado' && pai!=='liberado' ? pai : e
}
/** Apenas descreve os estados recebidos; nunca concede liberação nem deduz um motivo comercial. */
export function funcoesParaAtivar(estados:Estados):FuncaoAtivacao[] {
  if (!estados) return []
  return [
    ...CATALOGO_MODULOS.map(m=>({id:m.id,nome:m.rotulo,grupo:m.grupo,
      estado:estadoDe(estados,NAV_PRINCIPAL.find(n=>n.rota==='/app/'+m.id)?.rota ?? '/app/'+m.id),
      tutorial:tutorialDaFuncao(m.rotulo)})),
    ...CATALOGO_RECURSOS.map(r=>({id:r.id,nome:r.rotulo,grupo:r.tela,estado:estadoNaArea(estados,r.id,r.tela),tutorial:tutorialDaFuncao(r.tela+' '+r.rotulo)})),
    ...CATALOGO_FILTROS.map(f=>({id:f.id,nome:f.rotulo,grupo:'Filtros de Oportunidades',estado:estadoFiltro(estados,f.id),tutorial:'buscar-oportunidades'})),
  ]
}
export function motivoDaLiberacao(estado:EstadoModulo) {
  return estado==='liberado' ? 'Liberada para esta conta.'
    : estado==='em_breve' ? 'Em breve. A disponibilização depende da administração da plataforma.'
    : 'Ainda não liberada para esta conta. A administração precisa conferir a disponibilidade e as condições de acesso.'
}
export const CONFIGURACOES_ATIVACAO = [
  {id:'empresa',nome:'Empresa e perfil de oportunidades',tutorial:'configurar-empresa',texto:'Cadastre o CNPJ e o que sua empresa vende para orientar as buscas e o Radar.'},
  {id:'equipe',nome:'Equipe e permissões',tutorial:'convidar-equipe',texto:'O responsável pela conta convida a equipe e escolhe o papel de cada pessoa.'},
  {id:'ia',nome:'Conexão da inteligência artificial',tutorial:'configurar-ia',texto:'Confira a conexão e os créditos antes de executar agentes.'},
  {id:'avisos',nome:'Avisos no Android e iPhone',tutorial:'ativar-notificacoes',texto:'Autorize os avisos no aparelho em que deseja recebê-los e compare com o sino.'},
  {id:'app',nome:'Instalar o LicitaForce',tutorial:'instalar-app',texto:'Escolha o aplicativo adequado para o seu aparelho.'},
  {id:'sentinela',nome:'Sentinela e Vigia no Android',tutorial:'sentinela-instalar-android',texto:'Instale o Sentinela, conecte o portal e configure o trabalho com a tela bloqueada.'},
  {id:'permissoes',nome:'Permissões e bateria do Vigia',tutorial:'sentinela-ajustes-android',texto:'Confira notificações, bateria e os ajustes disponíveis na sua versão do Android.'},
  {id:'pregao',nome:'Pregão ao Vivo e login no portal',tutorial:'pregao-conectar-portal',texto:'Conecte o programa à conta e faça o login no portal oficial antes de acompanhar a sala.'},
] as const
