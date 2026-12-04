import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { avisoDaCompra, percentualMeta, precisaAtencao, rotaOportunidade, taxaLeitura, taxaVitoria, type Metricas } from './mentoria'
import { CartaoAvisoMentoria } from '@/components/MentoriaAviso'
import type { CompraPNCP } from './pncp'

const compra = {
  numeroControlePNCP: '12345678000190-1-000123/2026', modalidadeNome: 'Pregão - Eletrônico', objetoCompra: 'Aquisição de  notebooks\npara as escolas',
  orgaoEntidade: { cnpj: '12345678000190', razaoSocial: 'PREFEITURA DE CAMPINAS' }, unidadeOrgao: { ufSigla: 'SP', municipioNome: 'Campinas' },
  valorTotalEstimado: 250000, dataEncerramentoProposta: '2026-12-20T10:00:00',
} as unknown as CompraPNCP

const membro = (m: Partial<Metricas>): Metricas => ({ org_id: 'o', nome: 'A', entrou_em: '2026-12-01', avisos: 0, lidos: 0, oportunidades: 0, aproveitadas: 0, processos: 0, em_andamento: 0, ganhos: 0, perdidos: 0, valor_ganho: 0, ultimo_acesso: new Date().toISOString(), ...m })

describe('mentoria', () => {
  it('leva o número de controle do PNCP à página do edital', () => {
    expect(rotaOportunidade('12345678000190-1-000123/2026')).toBe('/app/oportunidades/12345678000190/2026/123')
    expect(rotaOportunidade('lixo')).toBeNull()
  })

  it('monta o aviso de oportunidade com órgão, valor e prazo', () => {
    const a = avisoDaCompra(compra)
    expect(a.titulo).toBe('Pregão - Eletrônico: Aquisição de notebooks para as escolas')
    expect(a.link).toBe('/app/oportunidades/12345678000190/2026/123')
    expect(a.dados).toMatchObject({ orgao: 'PREFEITURA DE CAMPINAS', uf: 'SP', valor: 250000, abertura: '2026-12-20T10:00:00' })
    const longo = avisoDaCompra({ ...compra, objetoCompra: 'x'.repeat(400) } as CompraPNCP)
    expect(longo.titulo.length).toBeLessThanOrEqual(160)
    expect(longo.titulo.endsWith('…')).toBe(true)
  })

  it('calcula vitória e leitura só quando há base', () => {
    expect(taxaVitoria({ ganhos: 1, perdidos: 3 })).toBe(25)
    expect(taxaVitoria({ ganhos: 0, perdidos: 0 })).toBeNull()
    expect(taxaLeitura({ avisos: 4, lidos: 3 })).toBe(75)
    expect(taxaLeitura({ avisos: 0, lidos: 0 })).toBeNull()
  })

  it('aponta quem precisa de atenção', () => {
    const agora = Date.parse('2026-12-10T12:00:00Z')
    expect(precisaAtencao(membro({ ultimo_acesso: '2026-12-09T12:00:00Z' }), agora)).toBe(false)
    expect(precisaAtencao(membro({ ultimo_acesso: '2026-12-01T12:00:00Z' }), agora)).toBe(true)
    expect(precisaAtencao(membro({ ultimo_acesso: null }), agora)).toBe(true)
    expect(precisaAtencao(membro({ ultimo_acesso: '2026-12-09T12:00:00Z', avisos: 4, lidos: 1 }), agora)).toBe(true)
  })

  it('cartão da oportunidade mostra órgão, valor e o botão do edital', () => {
    const a = avisoDaCompra(compra)
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(CartaoAvisoMentoria, {
      aviso: { id: 'x', tipo: 'oportunidade', titulo: a.titulo, texto: 'Vale olhar o item 3', link: a.link, pncp_controle: a.pncp, dados: a.dados, criado_em: '2026-12-04T15:00:00Z' },
    })))
    expect(html).toContain('PREFEITURA DE CAMPINAS')
    expect(html).toContain('250.000,00')
    expect(html).toContain('Ver o edital')
    expect(html).toContain('href="/app/oportunidades/12345678000190/2026/123"')
  })

  it('percentual da meta fica entre 0 e 100', () => {
    expect(percentualMeta(1, 4)).toBe(25)
    expect(percentualMeta(7, 3)).toBe(100)
    expect(percentualMeta(0, 0)).toBe(0)
  })
})

describe('WhatsApp dos grupos', () => {
  it('monta a mensagem com título em negrito e link completo', async () => {
    const { textoWhatsapp } = await import('./mentoria')
    expect(textoWhatsapp('Pregão de notebooks', 'Propostas até sexta', '/app/oportunidades/1')).toBe('*Pregão de notebooks*\nPropostas até sexta\n\nhttps://licitaforce.com.br/app/oportunidades/1')
    expect(textoWhatsapp('Só título')).toBe('*Só título*')
  })
  it('aceita só link de convite de grupo e tira o final ?…', async () => {
    const { normalizarConvite, linkCompartilharWhatsapp } = await import('./mentoria')
    expect(normalizarConvite(' https://chat.whatsapp.com/AbC123?mode=r ')).toBe('https://chat.whatsapp.com/AbC123')
    expect(normalizarConvite('https://exemplo.com/x')).toBeNull()
    expect(linkCompartilharWhatsapp('a b')).toBe('https://wa.me/?text=a%20b')
  })
})
