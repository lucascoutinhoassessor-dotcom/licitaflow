import { describe, expect, it } from 'vitest'
import { passosFornecedores } from './passoFornecedores'
import type { Diagnostico } from './saude'

const diag = (faltando: string[], ia: 'ok' | 'falha'): Diagnostico => ({
  modo: 'parcial', verificado_em: '', plano: { aplicar: [], bloqueio: null }, resumo: { falhas: 0, atencao: 0 },
  migracoes: { total: 1, aplicadas: 0, sem_verificacao: 0, problemas: faltando.length ? [{ arquivo: '20261207100000_cotacao_fornecedores_ia.sql', estado: 'pendente', faltando, mais: 0, total: 1 }] : [] },
  configuracoes: [{ id: 'ia-agentes', area: 'IA', titulo: 'IA dos agentes', estado: ia, detalhe: ia === 'ok' ? 'Conexão ativa: anthropic.' : 'Nenhuma IA.', correcao: null, link: null }],
})
const planos = [
  { id: 'essencial', nome: 'Essencial', ativo: true, limites_ia: { 'fornecedores-ia': 10 } },
  { id: 'assessoria', nome: 'Assessoria', ativo: true, limites_ia: { 'fornecedores-ia': null } },
  { id: 'antigo', nome: 'Antigo', ativo: false, limites_ia: {} },
]

describe('passo a passo de Fornecedores com IA no master', () => {
  it('tudo pronto: liberado, banco ok, IA ativa, planos com buscas e uso do mês', () => {
    const p = passosFornecedores({ modulos: { agentes: { estado: 'liberado' } }, diagnostico: diag([], 'ok'), planos, consumo: [
      { org_id: 'a', agente: 'fornecedores-ia', novas: 3 }, { org_id: 'b', agente: 'fornecedores-ia', novas: 1 }, { org_id: 'a', agente: 'cotador', novas: 9 }] })
    expect(p.map((x) => [x.id, x.estado])).toEqual([['liberacao', 'ok'], ['banco', 'ok'], ['ia', 'ok'], ['planos', 'ok'], ['uso', 'info']])
    expect(p[3].detalhe).toContain('Essencial: 10 por mês · Assessoria: Sem limite')
    expect(p[3].detalhe).not.toContain('Antigo')
    expect(p[4].detalhe).toBe('4 busca(s) de 2 cliente(s).')
  })

  it('aponta o que falta: agente oculto, tabela ausente, sem IA e nenhum plano incluído', () => {
    const p = passosFornecedores({ modulos: { agentes: { estado: 'liberado' }, 'recurso-fornecedores-ia': { estado: 'oculto' } },
      diagnostico: diag(['t:public.ia_fornecedores_buscas'], 'falha'), planos: [{ id: 'essencial', nome: 'Essencial', ativo: true, limites_ia: {} }] })
    expect(p.map((x) => [x.id, x.estado])).toEqual([['liberacao', 'falha'], ['banco', 'falha'], ['ia', 'atencao'], ['planos', 'falha']])
    expect(p[0].detalhe).toContain('"Fornecedores com IA": oculto')
    expect(p[1].detalhe).toContain('20261207100000_cotacao_fornecedores_ia.sql')
    expect(p[3].detalhe).toContain('Essencial: Não incluído')
  })

  it('sem dados lidos, pede para conferir em vez de afirmar', () => {
    const p = passosFornecedores({})
    expect(p.map((x) => x.estado)).toEqual(['atencao', 'atencao', 'atencao', 'atencao'])
  })
})
