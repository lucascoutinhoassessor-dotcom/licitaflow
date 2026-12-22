export type TipoSecao = 'texto' | 'cards' | 'comparacao' | 'faq' | 'chamada'
export interface SecaoComercial {
  id: string
  tipo: TipoSecao
  titulo: string
  texto: string
  itens: { titulo: string; texto: string }[]
  oculta?: boolean
}

export const tiposSecao: Record<TipoSecao, string> = {
  texto: 'Texto', cards: 'Cards', comparacao: 'Comparação', faq: 'Perguntas frequentes', chamada: 'Chamada para ação',
}

const secao = (id: string, tipo: TipoSecao, titulo: string, texto: string, itens: [string, string][] = []): SecaoComercial =>
  ({ id, tipo, titulo, texto, itens: itens.map(([titulo, texto]) => ({ titulo, texto })) })

export const modeloVsl = {
  titulo: 'Quantas oportunidades de vender para o governo passaram sem que sua empresa soubesse?',
  descricao: 'Encontre editais com antecedência, consulte referências de preços e organize sua operação de licitações com o LicitaForce.',
  secoes: [
    secao('dores', 'cards', 'Quanto custa descobrir um edital tarde demais?', 'Uma oportunidade pode combinar com a sua empresa e ainda assim ficar pelo caminho. O prazo corre enquanto sua equipe procura o edital, levanta preços e atualiza os documentos.', [
      ['A oportunidade chega tarde', 'Você encontra um edital promissor quando já falta tempo para avaliar as condições e preparar a proposta.'],
      ['O preço vira uma aposta', 'Sem referências de compras anteriores, fica mais difícil saber se o valor cobre seus custos e compete com o mercado.'],
      ['A operação perde tempo', 'Portais, documentos e planilhas espalhados dificultam o acompanhamento de prazos, certidões e próximos passos.'],
    ]),
    secao('rotina', 'comparacao', 'Da busca manual a uma rotina de decisão', '', [
      ['Na rotina tradicional', 'Percorrer portais, consultar documentos em pastas separadas e reconstruir o contexto a cada novo edital.'],
      ['Com o LicitaForce', 'Pesquisar oportunidades, consultar referências públicas e acompanhar processos e prazos com as informações organizadas.'],
    ]),
    secao('beneficios', 'cards', 'Chegue à decisão com mais contexto', 'Use as informações públicas para decidir onde vale investir o tempo da sua equipe.', [
      ['Encontre editais para o seu negócio', 'Use filtros e perfis de busca para concentrar a análise nas oportunidades que têm relação com o que você vende.'],
      ['Dê referência ao seu preço', 'Consulte histórico de compras públicas para entender valores praticados e preparar sua própria análise de custos.'],
      ['Entenda o mercado', 'Veja resultados públicos e fornecedores participantes para entender com quem sua empresa pode disputar.'],
      ['Planeje com antecedência', 'Consulte planos de contratação publicados para mapear demandas previstas e preparar a operação.'],
      ['Acompanhe prazos e documentos', 'Organize processos, tarefas e documentos. Use alertas e recursos de leitura de editais conforme os módulos do seu plano.'],
    ]),
    secao('objecoes', 'faq', 'Perguntas antes de escolher', '', [
      ['Estou começando. Por onde eu começo?', 'Escolha um produto ou serviço que sua empresa já entrega e pesquise editais relacionados. As condições do edital orientam a avaliação de cada disputa.'],
      ['Já uso outra plataforma. Faz sentido avaliar o LicitaForce?', 'Compare usando um edital real da sua operação. Avalie o tempo gasto para encontrar a oportunidade, consultar referências e organizar a participação.'],
      ['Já encontro editais de graça. O que muda?', 'Os portais públicos continuam sendo a fonte oficial. O LicitaForce reúne ferramentas para pesquisar, analisar e acompanhar o trabalho depois que você encontra a oportunidade.'],
      ['Tenho pouco tempo e nenhuma equipe especializada. Consigo usar?', 'Comece com uma busca e um processo por vez. Adicione filtros, tarefas e alertas conforme sua rotina precisar.'],
      ['E se eu tiver dificuldade com tecnologia?', 'Comece pela busca e pelos filtros. Use a VSL para conhecer o fluxo e incorpore os outros recursos à medida que precisar.'],
      ['Como sei se minha empresa está preparada e se o plano vale o investimento?', 'Revise os requisitos de um edital compatível com a sua operação. Compare o preço do plano com o tempo que sua equipe gasta hoje para pesquisar, revisar e acompanhar oportunidades.'],
    ]),
    secao('oferta', 'chamada', 'O custo da ferramenta é visível. O de descobrir oportunidades tarde demais é mais difícil de medir.', 'Confira o plano e o preço para começar a organizar a sua operação de vendas ao governo.'),
  ],
}

export function sugerirSlug(titulo: string) {
  return titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '')
}
