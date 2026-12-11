import type { RecursoCatalogo } from './recursos'
import type { EstadoModulo } from './modulos'

/** Ações existentes do cliente: continuam liberadas até o master configurar cada uma. */
export const RECURSOS_DOCUMENTAIS: RecursoCatalogo[] = [
  { id: 'recurso-gerar-propostas-declaracoes', tela: 'Documentos', rotulo: 'Preparar propostas e declarações', descricao: 'Abre o estúdio que reúne os modelos de proposta, declaração e coletânea em Documentos, Oportunidades e Processos.', padrao: 'liberado' },
  { id: 'recurso-modelo-proposta', tela: 'Documentos', rotulo: 'Modelos de proposta comercial', descricao: 'Separa propostas, itens e preços dos modelos de declaração no estúdio.', padrao: 'liberado' },
  { id: 'recurso-modelos-declaracao', tela: 'Documentos', rotulo: 'Modelos e coletânea de declarações', descricao: 'Mostra declarações individuais e coletâneas. O pacote de proposta com declarações exige as duas categorias.', padrao: 'liberado' },
  { id: 'recurso-cadastrar-documento', tela: 'Documentos', rotulo: 'Cadastrar documento ou certidão', padrao: 'liberado' },
  { id: 'recurso-abrir-documento', tela: 'Documentos', rotulo: 'Abrir documento cadastrado', descricao: 'Botão de prévia do documento salvo, não muda as permissões do arquivo no armazenamento.', padrao: 'liberado' },
  { id: 'recurso-editar-documento', tela: 'Documentos', rotulo: 'Editar documento cadastrado', padrao: 'liberado' },
  { id: 'recurso-excluir-documento', tela: 'Documentos', rotulo: 'Excluir documento cadastrado', padrao: 'liberado' },
  { id: 'recurso-criar-contrato', tela: 'Contratos', rotulo: 'Cadastrar contrato ou ata', descricao: 'Inclui Novo contrato e a abertura do formulário a partir de processo ganho.', padrao: 'liberado' },
  { id: 'recurso-editar-contrato', tela: 'Contratos', rotulo: 'Editar contrato', padrao: 'liberado' },
  { id: 'recurso-excluir-contrato', tela: 'Contratos', rotulo: 'Excluir contrato', padrao: 'liberado' },
  { id: 'recurso-exportar-contratos-pdf', tela: 'Contratos', rotulo: 'Exportar lista de contratos em PDF', padrao: 'liberado' },
  { id: 'recurso-exportar-contrato-pdf', tela: 'Contratos', rotulo: 'Exportar relatório de um contrato em PDF', padrao: 'liberado' },
  { id: 'recurso-registrar-empenho', tela: 'Contratos', rotulo: 'Registrar empenho', padrao: 'liberado' },
  { id: 'recurso-editar-empenho', tela: 'Contratos', rotulo: 'Editar empenho', padrao: 'liberado' },
  { id: 'recurso-excluir-empenho', tela: 'Contratos', rotulo: 'Excluir empenho', padrao: 'liberado' },
  { id: 'recurso-registrar-entrega', tela: 'Contratos', rotulo: 'Registrar entrega de empenho', padrao: 'liberado' },
  { id: 'recurso-registrar-fatura', tela: 'Contratos', rotulo: 'Registrar fatura', padrao: 'liberado' },
  { id: 'recurso-editar-fatura', tela: 'Contratos', rotulo: 'Editar fatura', padrao: 'liberado' },
  { id: 'recurso-marcar-fatura-paga', tela: 'Financeiro', rotulo: 'Atalho para marcar fatura como paga', descricao: 'Botão Marcar paga do Financeiro e do detalhe do contrato. A edição de faturas tem controle próprio.', padrao: 'liberado' },
  { id: 'recurso-exportar-financeiro-pdf', tela: 'Financeiro', rotulo: 'Exportar relatório financeiro em PDF', padrao: 'liberado' },
]

/** Centraliza a disponibilidade do estúdio para as três portas de entrada. */
export function categoriasGeracaoDocumento(estado: (id: string) => EstadoModulo) {
  const propostas = estado('recurso-modelo-proposta') === 'liberado'
  const declaracoes = estado('recurso-modelos-declaracao') === 'liberado'
  return {
    propostas,
    declaracoes,
    alguma: propostas || declaracoes,
    titulo: propostas && declaracoes ? 'Propostas e declarações'
      : propostas ? 'Propostas' : 'Declarações',
  }
}
