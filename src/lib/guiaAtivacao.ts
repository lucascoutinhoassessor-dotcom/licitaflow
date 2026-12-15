import portais from '../../desktop/src/liberacaoPortais.cjs'
import { CATALOGO_MODULOS, estadoDe, type Estados, type EstadoModulo } from './modulos'
import { CATALOGO_RECURSOS, estadoRecurso } from './recursos'
import { CATALOGO_FILTROS, estadoFiltro } from './filtrosLiberacao'
import { NAV_PRINCIPAL } from './navegacao'
import { RECURSOS_INDIVIDUAIS, recursoDaRota } from './recursosIndividuais'
import { combinarEstadoMonitor } from './recursosOportunidadesProcessos'
import { categoriasGeracaoDocumento } from './recursosDocumentais'

export interface FuncaoAtivacao { id:string; nome:string; grupo:string; estado:EstadoModulo; tutorial:string }
export const TUTORIAL_LIBERACAO = 'liberar-funcionalidades'
export function tutorialDaFuncao(texto:string) {
  const t=texto.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  if (/sentinela|vigia|monitorar/.test(t)) return 'sentinela-retomar-leitura'
  if (/pregao ao vivo|disputa/.test(t)) return 'pregao-conectar-portal'
  if (/planilha|engenharia/.test(t)) return 'planilhas-uso'
  if (/leitor|ler edital/.test(t)) return 'leitor-edital'
  if (/analise de empresas|participacoes|concorrentes|contratos da empresa/.test(t)) return 'analise-empresas'
  if (/pdf|financeiro|contratos/.test(t)) return 'pdf-contratos-financeiro'
  if (/historico|preco/.test(t)) return 'historico-precos'
  if (/analise de mercado|mercado|contratacoes/.test(t)) return 'analise-mercado'
  if (/juridico|minuta/.test(t)) return 'minutas-juridicas'
  if (/document|certid/.test(t)) return 'documentos-validade'
  if (/prazo|agenda/.test(t)) return 'agenda-prazos'
  if (/process|tarefa/.test(t)) return 'funil-processos'
  if (/oportunidade|filtro|radar/.test(t)) return 'buscar-oportunidades'
  if (/\bia\b|\bagentes\b/.test(t)) return 'configurar-ia'
  return TUTORIAL_LIBERACAO
}
const AREAS:Record<string,string[]> = {
  'Oportunidades':['/app/oportunidades'], 'Processos':['/app/processos'],
  'Oportunidades e processos':['/app/oportunidades','/app/processos'],
  'Análise de mercado':['/app/analise-mercado'], 'Análise de empresas':['/app/analise-empresas'],
  'Histórico de preços':['/app/historico-precos'], 'Agentes de IA':['/app/agentes'],
  'Planilhas':['/app/planilhas'], 'Financeiro':['/app/financeiro'], 'Contratos':['/app/contratos'],
  'Documentos':['/app/documentos'], 'Agenda e prazos':['/app/prazos'], 'Jurídico':['/app/juridico'],
  'Relatórios':['/app/relatorios'], 'Pregão ao Vivo':['/app/pregao-ao-vivo'],
  'Listas':['/app/oportunidades','/app/historico-precos','/app/analise-empresas/empresa'],
}
function combinar(a:EstadoModulo,b:EstadoModulo):EstadoModulo {
  return a==='oculto'||b==='oculto'?'oculto':a==='em_breve'||b==='em_breve'?'em_breve':a
}
function estadoNaArea(estados:Estados, id:string, tela:string):EstadoModulo {
  let e:EstadoModulo=id.startsWith('recurso-pav-portal-') ? portais.estadoPortalDaConta(estados,id.slice('recurso-pav-portal-'.length)) : estadoRecurso(estados,id)
  if (id==='recurso-planilhas-engenharia' && estados?.[id]==='em_breve') e='em_breve'
  const individual=RECURSOS_INDIVIDUAIS.find(r=>r.id===id)
  const prefixo=individual?.prefixo
  if (prefixo) {
    const rota=prefixo.endsWith('/')?prefixo+'exemplo':prefixo
    // O mesmo resolvedor do menu inclui pai e a ação própria de uma rota interna.
    if (recursoDaRota(rota)===id) e=combinar(e,estadoDe(estados,rota))
  }
  const pais=(AREAS[tela]??[]).map(rota=>estadoDe(estados,rota))
  // Ações compartilhadas podem ser usadas em qualquer uma das portas de entrada.
  const pai=pais.some(e=>e==='liberado'||e==='teste')?'liberado':pais.includes('em_breve')?'em_breve':pais.length?'oculto':'liberado'
  e=combinar(e,pai)
  if (id==='recurso-monitorar-processo') e=combinarEstadoMonitor(e,estadoRecurso(estados,'recurso-agente-sentinela'))
  if (id==='recurso-gerar-propostas-declaracoes' && !categoriasGeracaoDocumento(r=>estadoRecurso(estados,r)).alguma) e='oculto'
  if (id==='recurso-modelo-proposta'||id==='recurso-modelos-declaracao')
    e=combinar(e,estadoRecurso(estados,'recurso-gerar-propostas-declaracoes'))
  return e
}
/** Apenas descreve as liberações da conta; permissões do papel e configurações ainda se aplicam. */
export function funcoesParaAtivar(estados:Estados):FuncaoAtivacao[] {
  if (!estados) return []
  return [
    ...CATALOGO_MODULOS.map(m=>({id:m.id,nome:m.rotulo,grupo:m.grupo,
      estado:estadoDe(estados,NAV_PRINCIPAL.find(n=>n.rota==='/app/'+m.id)?.rota ?? '/app/'+m.id),
      tutorial:tutorialDaFuncao(m.rotulo)})),
    ...CATALOGO_RECURSOS.map(r=>({id:r.id,nome:r.rotulo,grupo:r.tela,estado:estadoNaArea(estados,r.id,r.tela),tutorial:tutorialDaFuncao(r.tela+' '+r.rotulo)})),
    ...CATALOGO_FILTROS.map(f=>({id:f.id,nome:f.rotulo,grupo:'Filtros de Oportunidades',
      estado:combinar(estadoFiltro(estados,f.id),estadoDe(estados,'/app/oportunidades')),tutorial:'buscar-oportunidades'})),
  ]
}
export function motivoDaLiberacao(estado:EstadoModulo) {
  return estado==='liberado' ? 'Liberada para esta conta. O papel da equipe e as configurações de uso ainda se aplicam.'
    : estado==='em_breve' ? 'Em breve. A disponibilização depende da administração da plataforma.'
    : 'A função ou sua área ainda não está liberada para esta conta. A administração precisa conferir a disponibilidade e as condições de acesso.'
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
