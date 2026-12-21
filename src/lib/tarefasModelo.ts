// Checklist pronta de cada processo: tarefas e prazos típicos de um pregão eletrônico (Lei 14.133/2021),
// com as datas calculadas a partir da sessão pública. O usuário escolhe quais criar e pode ajustar antes.
import type { Modalidade, TipoPrazo } from './dominio'

export interface SugestaoTarefa {
  chave: string
  tipo: 'tarefa' | 'prazo'
  tipoPrazo?: TipoPrazo
  titulo: string
  descricao?: string
  /** ISO ou null quando não há como calcular (processo sem data de sessão). */
  quando: string | null
  /** Marcada para criar. */
  marcada: boolean
  origem: 'modelo' | 'ia'
  fonte?: { documento: string; pagina: number | null; texto: string }
}

interface Modelo {
  chave: string
  tipo: 'tarefa' | 'prazo'
  tipoPrazo?: TipoPrazo
  titulo: string
  descricao: string
  /** Dias em relação à sessão (negativo = antes). */
  dias: number
  /** Conta só dias úteis (seg–sex). */
  uteis?: boolean
  hora: number
}

export const CHECKLIST_PADRAO: Modelo[] = [
  { chave: 'ler-edital', tipo: 'tarefa', titulo: 'Ler o edital, o termo de referência e os anexos', descricao: 'Anotar exigências de habilitação, amostra, prazo de entrega, garantia e critério de julgamento.', dias: -8, hora: 9 },
  { chave: 'documentos', tipo: 'tarefa', titulo: 'Conferir certidões e documentos de habilitação', descricao: 'Ver a validade das certidões e separar atestados, balanço e declarações pedidas no edital.', dias: -6, hora: 9 },
  { chave: 'cotar', tipo: 'tarefa', titulo: 'Cotar os itens com fornecedores', descricao: 'Pedir preço, prazo e frete para calcular o custo de cada item.', dias: -6, hora: 14 },
  { chave: 'esclarecimento', tipo: 'prazo', tipoPrazo: 'esclarecimento', titulo: 'Último dia para pedir esclarecimento', descricao: 'Até 3 dias úteis antes da abertura (art. 164 da Lei 14.133/2021). Confira o prazo exato no edital.', dias: -3, uteis: true, hora: 18 },
  { chave: 'impugnacao', tipo: 'prazo', tipoPrazo: 'impugnacao', titulo: 'Último dia para impugnar o edital', descricao: 'Até 3 dias úteis antes da abertura (art. 164 da Lei 14.133/2021). Confira o prazo exato no edital.', dias: -3, uteis: true, hora: 18 },
  { chave: 'preco-limite', tipo: 'tarefa', titulo: 'Definir o preço-limite de cada item', descricao: 'Custo, impostos, frete e margem: o menor valor que ainda vale a pena ofertar na disputa.', dias: -2, uteis: true, hora: 10 },
  { chave: 'proposta', tipo: 'tarefa', titulo: 'Cadastrar a proposta e os anexos no portal', descricao: 'Enviar antes da abertura da sessão; depois dela não dá mais para incluir.', dias: -1, uteis: true, hora: 10 },
  { chave: 'sessao', tipo: 'prazo', tipoPrazo: 'sessao', titulo: 'Sessão pública (disputa de lances)', descricao: 'Entrar no portal alguns minutos antes, com o preço-limite em mãos.', dias: 0, hora: -1 },
  { chave: 'habilitacao', tipo: 'tarefa', titulo: 'Acompanhar o chat e enviar a proposta ajustada e a habilitação', descricao: 'O pregoeiro costuma dar poucas horas para enviar depois da convocação.', dias: 0, hora: -1 },
  { chave: 'resultado', tipo: 'tarefa', titulo: 'Conferir o resultado e decidir sobre recurso', descricao: 'A intenção de recurso é manifestada na sessão; as razões, em 3 dias úteis (art. 165).', dias: 3, uteis: true, hora: 17 },
]

/** Prazos legais dependem do edital e da fase: os demais modelos não inventam datas legais. */
const tarefa=(chave:string,titulo:string,descricao:string,dias=-2):Modelo=>({chave,titulo,descricao,tipo:'tarefa',dias,hora:9})
export function modeloCertame(modalidade:Modalidade):Modelo[]{
 if(modalidade==='pregao_eletronico'||modalidade==='pregao_presencial')return CHECKLIST_PADRAO
 const comum=[CHECKLIST_PADRAO[0],CHECKLIST_PADRAO[1]]
 const conferir=tarefa('conferir-prazos','Conferir os prazos e as etapas no edital','Registre as datas oficiais de protocolo, esclarecimento, impugnação e recurso que se aplicam ao certame. Não use automaticamente os prazos de pregão.',-5)
 const resultado=tarefa('acompanhar-resultado','Acompanhar o resultado e as próximas obrigações','Conferir publicação, possibilidade de recurso, assinatura e obrigações previstas no instrumento convocatório.',1)
 if(modalidade.startsWith('leilao_'))return [comum[0],conferir,tarefa('bem','Verificar o bem, a matrícula ou o registro e os ônus','Conferir ocupação, dívidas, restrições, estado do bem e regras de visitação e transferência.',-6),tarefa('teto','Definir o teto máximo de oferta e o custo total','Somar comissão, tributos, regularização e despesas. No leilão, controle o valor máximo da oferta.',-3),tarefa('cadastro','Concluir cadastro, habilitação e caução quando exigida','Conferir o portal, as exigências do edital e a confirmação de participação.'),tarefa('participar-leilao','Participar do leilão conforme a programação oficial','Confira horário, regras de prorrogação e limite máximo de oferta.',0),tarefa('pagamento-transferencia','Conferir arrematação, pagamento e transferência','Registre os vencimentos reais e reúna os documentos de regularização.',1)]
 if(modalidade==='dispensa'||modalidade==='dispensa_eletronica')return [...comum,conferir,CHECKLIST_PADRAO[2],tarefa('dispensa-proposta','Preparar e enviar cotação ou proposta de dispensa','Conferir validade, tributos, entrega e janela de envio. A disputa só ocorre quando prevista.'),resultado]
 if(modalidade==='inexigibilidade')return [...comum,conferir,tarefa('justificar','Reunir a comprovação da hipótese de inexigibilidade','Conferir exclusividade ou os requisitos legais da hipótese aplicável. Não pressupõe disputa de lances.',-4),tarefa('justificar-preco','Reunir justificativa de preço e proposta','Organizar evidências de preço, escopo, condições e documentação exigida.'),resultado]
 if(modalidade==='credenciamento')return [...comum,conferir,tarefa('habilitar','Protocolar o pedido de credenciamento','Conferir requisitos, documentos, condições de remuneração e canal de protocolo.'),tarefa('vigencia','Controlar validade e renovação do credenciamento','Registrar validade, atualização documental e regras de convocação.',1),resultado]
 if(modalidade==='manifestacao_interesse')return [...comum,conferir,tarefa('estudos','Preparar os estudos da manifestação de interesse','Verificar escopo, formato, propriedade intelectual, autorização e eventual ressarcimento.',-4),tarefa('protocolar-estudos','Protocolar os estudos e guardar comprovantes','Confirmar o prazo oficial e acompanhar avaliação e pedidos de complementação.'),resultado]
 if(modalidade==='pre_qualificacao')return [...comum,conferir,tarefa('prequalificar','Preparar e protocolar a pré-qualificação','Verificar requisitos técnicos e documentais e guardar comprovantes.'),tarefa('certificado','Controlar certificado e validade da pré-qualificação','Conferir atualização cadastral e condições para participar das futuras contratações.',1),resultado]
 if(modalidade==='dialogo_competitivo')return [...comum,conferir,tarefa('interesse-dialogo','Manifestar interesse e comprovar os requisitos de seleção','Conferir os requisitos de admissão e o prazo oficial.',-5),tarefa('dialogo','Preparar a participação no diálogo e a confidencialidade','Organizar a solução e controlar as comunicações autorizadas e o sigilo.',-3),tarefa('proposta-final','Preparar a proposta final após o encerramento do diálogo','Somente conforme as condições e o calendário divulgados pela Administração.'),resultado]
 if(modalidade==='concurso')return [...comum,conferir,tarefa('trabalho','Preparar o trabalho conforme o regulamento do concurso','Conferir anonimato, critérios técnicos, autoria, direitos e premiação.',-4),tarefa('entrega-concurso','Entregar o trabalho e guardar o protocolo','Confirmar formato, canal, prazo e identificação exigidos.'),resultado]
 if(modalidade==='concorrencia'||modalidade==='concorrencia_eletronica')return [...comum,conferir,tarefa('projeto','Analisar projetos, planilhas e requisitos técnicos','Conferir orçamento, capacidade técnica, visitas e critério de julgamento.',-5),tarefa('proposta-concorrencia','Preparar proposta técnica e/ou de preços','Seguir o critério do edital; conferir custos, garantia e cronograma.'),resultado]
 return [...comum,conferir,tarefa('entrega','Preparar e protocolar a documentação exigida','Confira as regras específicas do certame e registre o comprovante.'),resultado]
}

/** Soma dias (corridos ou úteis) a uma data, mantendo o horário local. */
export function somarDias(base: Date, dias: number, uteis = false): Date {
  const d = new Date(base)
  if (!uteis) { d.setDate(d.getDate() + dias); return d }
  const passo = dias < 0 ? -1 : 1
  let falta = Math.abs(dias)
  while (falta > 0) {
    d.setDate(d.getDate() + passo)
    if (d.getDay() !== 0 && d.getDay() !== 6) falta--
  }
  return d
}

/**
 * Sugestões da checklist pronta para um processo. Datas que já passaram vêm desmarcadas; prazos sem data de
 * sessão não entram (prazo precisa de data); itens que já existem no processo (mesmo título) não se repetem.
 */
export function sugestoesPadrao(dataAbertura: string | null, existentes: string[] = [], agora = new Date(), modalidade: Modalidade = 'pregao_eletronico'): SugestaoTarefa[] {
  const sessao = dataAbertura ? new Date(dataAbertura) : null
  const ja = new Set(existentes.map(normalizar))
  const lista: SugestaoTarefa[] = []
  for (const m of modeloCertame(modalidade)) {
    if (ja.has(normalizar(m.titulo))) continue
    let quando: Date | null = null
    if (sessao && !Number.isNaN(sessao.getTime())) {
      quando = somarDias(sessao, m.dias, m.uteis)
      if (m.hora >= 0) quando.setHours(m.hora, 0, 0, 0)
    }
    if (m.tipo === 'prazo' && !quando) continue
    lista.push({
      chave: m.chave, tipo: m.tipo, tipoPrazo: m.tipoPrazo, titulo: m.titulo, descricao: m.descricao,
      quando: quando ? quando.toISOString() : null, marcada: !quando || quando.getTime() > agora.getTime(), origem: 'modelo',
    })
  }
  return lista
}

export const chaveTituloTarefa = (titulo: string) => titulo.slice(0, 300).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Valor para <input type="datetime-local"> a partir de ISO (horário local). */
export function paraCampoData(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const z = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`
}

/** ISO a partir do valor de <input type="datetime-local">, ou null. */
export function doCampoData(v: string): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
