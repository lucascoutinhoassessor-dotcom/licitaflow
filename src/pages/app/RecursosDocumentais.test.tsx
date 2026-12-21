import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GerarDocumento } from '@/components/GerarDocumento'
import { RECURSOS_DOCUMENTAIS } from '@/lib/recursosDocumentais'
import { estadoRecurso } from '@/lib/recursos'
import type { EstadoModulo } from '@/lib/modulos'
import Documentos from './Documentos'
import Contratos from './contratos/Contratos'
import ContratoDetalhe from './contratos/ContratoDetalhe'
import Financeiro from './Financeiro'

const { recursos, perfil, dados } = vi.hoisted(() => ({
  recursos: { estados: {} as Record<string, EstadoModulo> },
  perfil: { podeEditar: true },
  dados: {
    org: { id: 'org' },
    empresa: { id: 'empresa', razao_social: 'Empresa Fictícia' },
    contrato: { id: 'ct', org_id: 'org', empresa_id: 'empresa', numero: 'CT-01', status: 'ativo', tipo: 'contrato', valor_total: 100 },
    empenho: { id: 'emp', org_id: 'org', contrato_id: 'ct', numero: 'NE-01', status: 'recebido', valor: 40 },
    fatura: { id: 'fat', org_id: 'org', contrato_id: 'ct', numero_nf: 'NF-01', status: 'emitida', valor: 25 },
    docs: [
      { id: 'fgts', org_id: 'org', empresa_id: 'empresa', processo_id: null, categoria: 'certidao', nome: 'CRF FGTS', storage_path: 'org/crf.pdf', validade: null },
      { id: 'pdf', categoria: 'certidao', nome: 'Anexo PDF', storage_path: 'org/anexo.pdf' },
      { id: 'prop', categoria: 'proposta', nome: 'Proposta particular', storage_path: 'org/prop.json' },
      { id: 'decl', categoria: 'declaracao', nome: 'Declaração particular', storage_path: 'org/decl.json' },
    ],
  },
}))

vi.mock('@/hooks/useModulos', () => ({
  useRecursos: () => ({ estados: recursos.estados, estado: (id: string) => recursos.estados[id] ?? 'liberado' }),
  useEtiquetasFuncionalidades: () => () => undefined,
}))
vi.mock('@/providers/OrgProvider', () => ({
  useOrg: () => ({ org: dados.org, empresa: dados.empresa, empresas: [dados.empresa], podeEditar: perfil.podeEditar }),
}))
vi.mock('@/hooks/useDados', () => ({
  useLista: () => ({ data: dados.docs, isSuccess: true }),
  useRegistro: () => ({ data: dados.contrato }),
  useNomeEmpresa: () => () => 'Empresa Fictícia',
  useSalvar: () => ({ salvar: { isPending: false }, excluir: { isPending: false } }),
}))
vi.mock('@/hooks/useFluxoContratual', () => ({
  useContratosDoFluxo: () => ({ data: [dados.contrato] }),
  useEmpenhosDoFluxo: () => ({ data: [dados.empenho] }),
  useDadosDoFluxo: () => ({
    empenhos: { data: [dados.empenho] },
    entregas: { data: [] },
    faturas: { data: [dados.fatura] },
  }),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({}),
}))
vi.mock('@/lib/supabase', () => ({ supabase: {}, mensagemErro: String }))

const documento = () => renderToStaticMarkup(<StaticRouter location="/app/documentos"><Documentos /></StaticRouter>)
const contratos = () => renderToStaticMarkup(<StaticRouter location="/app/contratos"><Contratos /></StaticRouter>)
const detalhe = () => renderToStaticMarkup(<StaticRouter location="/app/contratos/ct"><ContratoDetalhe /></StaticRouter>)
const financeiro = () => renderToStaticMarkup(<StaticRouter location="/app/financeiro"><Financeiro /></StaticRouter>)
const editor = () => renderToStaticMarkup(<GerarDocumento />)

beforeEach(() => { recursos.estados = {}; perfil.podeEditar = true })

describe('controles de Documentos, Contratos e Financeiro', () => {
  it('separa certidões originais de declarações e respeita a liberação do gerador', () => {
    expect(documento()).toContain('Conferir certidões e declarações')
    expect(documento()).toContain('Conferir validade')
    expect(documento()).toContain('Não identificada nos documentos carregados')
    expect(documento()).toContain('Abrir gerador de declarações')
    perfil.podeEditar = false
    expect(documento()).not.toContain('Abrir gerador de declarações')
    expect(documento()).toContain('Conferir certidões e declarações')
  })

  it('mantém os controles antigos liberados sem registro e permite ocultar cada ação individualmente', () => {
    expect(new Set(RECURSOS_DOCUMENTAIS.map(r => r.id)).size).toBe(RECURSOS_DOCUMENTAIS.length)
    for (const r of RECURSOS_DOCUMENTAIS) {
      expect(r.padrao).toBe('liberado')
      expect(estadoRecurso({ 'recurso-inverter-ordem': 'oculto' }, r.id)).toBe('liberado')
    }
    recursos.estados['recurso-cadastrar-documento'] = 'oculto'
    recursos.estados['recurso-editar-documento'] = 'em_breve'
    recursos.estados['recurso-excluir-documento'] = 'oculto'
    const html = documento()
    expect(html).not.toContain('Novo documento')
    expect(html).not.toContain('aria-label="Excluir"')
    expect(html).toContain('aria-label="Editar"')
    expect(html).toContain('fieldset disabled')
    expect(html).toContain('Em breve')
    expect(html).toContain('>Abrir</button>')
  })

  it('separa PDF da lista, PDF individual e PDF financeiro sem ocultar os dados', () => {
    recursos.estados['recurso-exportar-contratos-pdf'] = 'oculto'
    expect(contratos()).toContain('CT-01')
    expect(contratos()).not.toContain('Baixar relatório PDF')
    expect(detalhe()).toContain('Baixar relatório PDF')
    expect(financeiro()).toContain('Baixar relatório PDF')

    recursos.estados['recurso-exportar-contrato-pdf'] = 'em_breve'
    recursos.estados['recurso-exportar-financeiro-pdf'] = 'oculto'
    expect(detalhe()).toContain('fieldset disabled')
    expect(detalhe()).toContain('NE-01')
    expect(financeiro()).toContain('NF NF-01')
    expect(financeiro()).not.toContain('Baixar relatório PDF')
  })

  it('não concede edição nem pagamento quando as permissões originais são de leitura', () => {
    perfil.podeEditar = false
    expect(documento()).not.toContain('aria-label="Excluir"')
    expect(contratos()).not.toContain('Novo contrato')
    expect(detalhe()).not.toContain('Registrar empenho')
    expect(financeiro()).not.toContain('Marcar paga')
    expect(financeiro()).toContain('Baixar relatório PDF')
  })

  it('desliga o atalho de pagamento sem afetar o PDF ou os registros de faturas', () => {
    recursos.estados['recurso-marcar-fatura-paga'] = 'oculto'
    expect(financeiro()).not.toContain('Marcar paga')
    expect(financeiro()).toContain('Baixar relatório PDF')
    expect(financeiro()).toContain('NF NF-01')
  })
})

describe('categorias do estúdio de documentos', () => {
  it('mostra propostas, declarações e coletânea quando as duas categorias estão liberadas', () => {
    expect(editor()).toContain('Proposta particular')
    expect(editor()).toContain('Declaração particular')
    expect(editor()).toContain('Coletânea (0)')
    expect(editor()).toContain('Itens (1)')
  })

  it('oculta declarações e coletânea quando libera apenas propostas', () => {
    recursos.estados['recurso-modelos-declaracao'] = 'oculto'
    expect(editor()).toContain('Proposta particular')
    expect(editor()).toContain('Itens (1)')
    expect(editor()).not.toContain('Declaração particular')
    expect(editor()).not.toContain('Coletânea (0)')
    expect(editor()).not.toContain('Declarações mais comuns')
  })

  it('inicia com declaração e exclui itens e modelos de proposta quando libera apenas declarações', () => {
    recursos.estados['recurso-modelo-proposta'] = 'em_breve'
    expect(editor()).toContain('Confira a declaração antes de usar')
    expect(editor()).toContain('Declaração particular')
    expect(editor()).toContain('Coletânea (0)')
    expect(editor()).not.toContain('Proposta particular')
    expect(editor()).not.toContain('Itens (1)')
  })

  it('não monta o editor quando nenhuma categoria está liberada ou a porta é desativada', () => {
    recursos.estados['recurso-modelo-proposta'] = 'oculto'
    recursos.estados['recurso-modelos-declaracao'] = 'em_breve'
    expect(editor()).toBe('')
    expect(documento()).not.toContain('>Propostas e declarações</button>')
    recursos.estados = { 'recurso-gerar-propostas-declaracoes': 'oculto' }
    expect(editor()).toBe('')
  })
})
