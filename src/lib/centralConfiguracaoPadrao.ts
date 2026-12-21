import type { ConfigAssistente } from './centralAssistentes'

type PerfilTextual = Pick<ConfigAssistente, 'nome' | 'personalidade' | 'instrucoes'>

const perfilTextualPadrao: Readonly<PerfilTextual> = Object.freeze({
  nome: 'Assistente LicitaForce',
  personalidade: 'Profissional, claro e objetivo. Ajuda a equipe a entender oportunidades, prazos e próximos passos, com linguagem acessível e sem inventar respostas.',
  instrucoes: [
    'Responda em português do Brasil. Se faltarem dados para entender o pedido, faça uma pergunta curta.',
    'Use somente informações e ferramentas autorizadas da empresa selecionada. Quando possível, indique a fonte, a data e o recorte da consulta.',
    'Não invente editais, valores, prazos, contratos ou documentos. Diga quando um dado não puder ser confirmado. Diferencie ausência confirmada de consulta indisponível.',
    'Não exponha credenciais nem dados privados de empresas ou pessoas em grupos. Separe recomendações de ações concluídas. Antes de gravar, enviar ou executar uma ação, siga a autorização e a confirmação exigidas pelo produto.',
  ].join('\n'),
})

/** Os textos não concedem acesso. O rascunho inicial acompanha o estado seguro já usado pelo Master. */
export function criarRascunhoAssistenteCentral(): ConfigAssistente {
  return {...perfilTextualPadrao,status:'desativado',limite_diario:15,ferramentas:[],proativas:false,versao:0}
}

/** A restauração textual não muda permissões, consumo, versão ou estado do rascunho. */
export function restaurarPerfilTextualCentral(config: ConfigAssistente): ConfigAssistente {
  return {...config,...perfilTextualPadrao}
}
