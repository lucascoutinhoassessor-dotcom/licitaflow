import { expect, it } from 'vitest'
import type { Contrato, Empenho, Entrega, Fatura } from '../types/db'
import { faturaAtrasada, hojeBrasilia, pagamentoPorOrgao, resumoDoFluxo, selecionarFaturas, vincularFluxo } from './fluxoContratual'

const c: Contrato = { id: 'C-A', org_id: 'A', empresa_id: 'EA', numero: 'A-1', orgao_nome: 'Órgão A', valor_total: 1000,
  processo_id: null, tipo: 'contrato', orgao_cnpj: null, objeto: null, inicio_vigencia: '2026-11-01', fim_vigencia: null, status: 'ativo',
  gestor_orgao: null, observacoes: null, created_at: '2026-11-01' }
const e: Empenho = { id: 'E-A', org_id: 'A', contrato_id: c.id, processo_id: null, numero: 'NE01',
  data_emissao: '2026-12-01', valor: 600, prazo_entrega: null, status: 'entregue_parcial', observacoes: null, created_at: '2026-12-01' }
const en: Entrega = { id: 'EN-A', org_id: 'A', empenho_id: e.id, data_entrega: '2026-12-05', descricao: null, valor: 230, status: 'aceita' }
const nf: Fatura = { id: 'NF-A', org_id: 'A', empenho_id: e.id, contrato_id: null, numero_nf: '01', orgao_cnpj: null,
  data_emissao: '2026-12-05', vencimento: '2026-12-08', data_pagamento: null, valor: 80, status: 'liquidada', created_at: '2026-12-05' }

it('inclui fatura por empenho apenas se faltar vínculo direto e não duplica nem cruza o escopo', () => {
  const fluxo = vincularFluxo({
    contratos: [c, c], empenhos: [e, e, { ...e, id: 'E-B', contrato_id: 'C-B' }, { ...e, id: 'E-estranho', org_id: 'B' }],
    entregas: [en, en, { ...en, id: 'EN-estranha', org_id: 'B' }],
    faturas: [nf, nf, { ...nf, id: 'direta', contrato_id: c.id, empenho_id: 'E-B' },
      { ...nf, id: 'outro-contrato', contrato_id: 'C-B' }, { ...nf, id: 'outra-org', org_id: 'B', contrato_id: c.id },
      { ...nf, id: 'sem-vinculo', empenho_id: null }, { ...nf, id: 'empenho-alheio', empenho_id: 'E-B' }],
  })
  expect(fluxo.contratos).toHaveLength(1)
  expect(fluxo.empenhos.map(x => x.id)).toEqual([e.id])
  expect(fluxo.entregas.map(x => x.id)).toEqual([en.id])
  expect(fluxo.faturas.map(x => x.fatura.id)).toEqual([nf.id, 'direta'])
})

it('separa compromisso, entrega explícita, faturado, aberto, atrasado e recebido sem contar cancelados', () => {
  const fluxo = vincularFluxo({
    contratos: [c], empenhos: [e, { ...e, id: 'cancelado', valor: 99, status: 'cancelado' }],
    entregas: [en, { ...en, id: 'sem-valor', valor: null }, { ...en, id: 'agendada', status: 'agendada', valor: 99 },
      { ...en, id: 'recusada', status: 'recusada', valor: 99 }, { ...en, id: 'cancelada', empenho_id: 'cancelado', valor: 99 }],
    faturas: [nf, { ...nf, id: 'paga', status: 'paga', valor: 150, data_pagamento: '2026-12-07' },
      { ...nf, id: 'negociacao', valor: 19.91, status: 'atestada', vencimento: null },
      { ...nf, id: 'cancelada', status: 'cancelada', valor: 999 }, { ...nf, id: 'futura', status: 'emitida', vencimento: '2027-01-05', valor: .09 }],
  })
  expect(resumoDoFluxo(fluxo, '', '2026-12-09')).toMatchObject({
    contratado: 1000, empenhado: 600, entregue: 230, faturado: 250, aberto: 100, atraso: 80, recebido: 150,
    totalEntregas: 2, totalAReceber: 3, totalFaturadas: 4, totalPagas: 1, totalAtrasadas: 1,
  })
  expect(resumoDoFluxo(fluxo, '2026-12', '2026-12-09')).toMatchObject({
    contratado: null, empenhado: 600, entregue: 230, faturado: 250, aberto: 80, atraso: 80, recebido: 150,
  })
  expect(selecionarFaturas(fluxo.faturas, 'todas', '2026-12').map(x => x.fatura.id).sort()).toEqual([nf.id, 'cancelada', 'paga'].sort())
  expect(selecionarFaturas(fluxo.faturas, 'pagas', '2026-12').map(x => x.fatura.id)).toEqual(['paga'])
  expect(pagamentoPorOrgao(fluxo.faturas, '2026-12')).toMatchObject([{ orgao: 'Órgão A', n: 1, media: 2, aberto: 80 }])
})

it('não presume valor financeiro de uma entrega sem valor ou de contrato sem cifra', () => {
  const fluxo = vincularFluxo({ contratos: [{ ...c, valor_total: null }], empenhos: [e], entregas: [{ ...en, valor: null }], faturas: [] })
  expect(resumoDoFluxo(fluxo)).toMatchObject({ contratado: null, entregue: null, empenhado: 600, recebido: 0, aberto: 0 })
  expect(hojeBrasilia(new Date('2026-12-09T02:59:59Z'))).toBe('2026-12-08')
  expect(faturaAtrasada(nf, '2026-12-08')).toBe(false)
  expect(faturaAtrasada(nf, '2026-12-09')).toBe(true)
  expect(faturaAtrasada({ ...nf, vencimento: '2026-11-31' }, '2026-12-09')).toBe(false)
})
