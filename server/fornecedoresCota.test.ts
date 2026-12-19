import { describe, expect, it } from 'vitest'
import { lerCota, textoCota } from './iaCliente.js'
import { resumirFalhasGemini } from './fornecedoresFontes.js'

// Formato real do 429 do Google (RESOURCE_EXHAUSTED com QuotaFailure e RetryInfo).
const google429 = (quotaId: string, quotaValue: string, retry = '37s') => ({
  error: {
    code: 429, status: 'RESOURCE_EXHAUSTED',
    message: `You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: ${quotaValue}, model: gemini-2.5-flash. Please retry in 37.2s.`,
    details: [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId, quotaValue }] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: retry },
    ],
  },
})

describe('limite do Google na pesquisa de fornecedores', () => {
  it('lê limite por dia do plano grátis', () => {
    const c = lerCota(google429('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '20'))
    expect(c).toEqual({ periodo: 'dia', gratis: true, limite: 20, tentarEm: 37 })
    expect(textoCota(c)).toBe('limite por dia do plano grátis (20 pedidos)')
  })
  it('lê limite por minuto com o tempo de espera', () => {
    expect(textoCota(lerCota(google429('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '10')))).toBe('limite por minuto do plano grátis (10 pedidos); tente de novo em 37 s')
  })
  it('limite zero: o plano grátis não inclui o modelo', () => {
    expect(textoCota(lerCota({ error: { message: 'Quota exceeded for metric generate_content_free_tier_requests, limit: 0' } }))).toBe('o plano grátis não inclui este modelo')
  })
  it('sem informação: texto vazio', () => {
    expect(textoCota(lerCota({ error: { message: 'Quota exceeded' } }))).toBe('')
  })
  it('resume o que cada modelo respondeu', () => {
    const e = resumirFalhasGemini([
      { modelo: 'gemini-2.5-flash', erro: { cota: true, cotaInfo: { periodo: 'dia', gratis: true, limite: 20, tentarEm: null } } },
      { modelo: 'gemini-2.5-flash-lite', erro: { cota: true, cotaInfo: { periodo: 'minuto', gratis: true, limite: 15, tentarEm: 40 } } },
    ])
    expect(e?.status).toBe(429)
    expect(e?.message).toContain('gemini-2.5-flash: limite por dia do plano grátis (20 pedidos)')
    expect(e?.message).toContain('gemini-2.5-flash-lite: limite por minuto do plano grátis (15 pedidos); tente de novo em 40 s')
    expect(e?.message).toContain('faturamento')
  })
  it('sem cota envolvida, deixa o último erro valer', () => {
    expect(resumirFalhasGemini([{ modelo: 'x', erro: { sobrecarga: true } }])).toBeNull()
  })
})
