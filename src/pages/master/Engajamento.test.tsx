import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } }, mensagemErro: (e: unknown) => String(e) }))

const { default: Engajamento } = await import('./Engajamento')

const config = { ativo: true, ia_redige: true, revisao: true, tom: 'animado', max_dia: 2, dias: [1, 2, 3, 4, 5], manha: '09:10:00', almoco: '12:25:00', tarde: null, fim: '18:05:00', descanso_dias: 4, reserva: false, orientacao: null, plano_ativo: true }
const msg = (id: string, status: string, extra = {}) => ({ id, org_id: 'o1', cliente: 'Papelaria Ana', turno: 'manha', gatilho: 'disputa_hoje', modelo: 'manha-disputa',
  titulo: 'Bom dia! Hoje tem disputa', texto: 'Bom dia, Ana! Você tem 1 disputa(s) hoje.', link: '/app/processos', status, ia: true, lida: false, detalhe: null,
  criada_em: '2026-12-14T12:10:00Z', enviada_em: status === 'enviada' ? '2026-12-14T12:11:00Z' : null, ...extra })
const painel = {
  hoje: [msg('1', 'enviada', { lida: true }), msg('2', 'revisao', { cliente: 'Beto Obras', gatilho: 'ausente' })],
  dias: [{ dia: '2026-12-14', enviadas: 4, lidas: 1, clientes: 2 }],
  clientes: [{ org_id: 'o1', enviadas: 4, lidas: 1, ultima: '2026-12-14T12:11:00Z' }],
  turnos_hoje: [{ turno: 'manha', feito_em: '2026-12-14T12:10:00Z' }],
}
const modelos = [{ id: 'manha-disputa', turno: 'manha', gatilho: 'disputa_hoje', titulo: 'Bom dia! Hoje tem disputa', texto: 'Bom dia, {nome}!', link: '/app/processos', ativo: true }]

function render(dados: [unknown[], unknown][]) {
  const qc = new QueryClient()
  for (const [k, v] of dados) qc.setQueryData(k, v)
  const html = renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={qc}><Engajamento /></QueryClientProvider></MemoryRouter>)
  qc.clear()
  return html
}

describe('Master → IA de engajamento', () => {
  it('mostra a rotina ligada, os botões, a revisão, as mensagens do dia, os modelos e os clientes', () => {
    const html = render([[['engajamento-config'], config], [['admin-orgs'], [{ id: 'o1', nome: 'Papelaria Ana' }]], [['engajamento-painel'], painel],
      [['engajamento-modelos'], modelos], [['engajamento-clientes'], [{ org_id: 'o1', pausado: true, max_dia: null, orientacao: null }]],
      [['plano-resumo'], [{ org_id: 'o1', pontos: 340, nivel: 'Competidor', sequencia: 5, hoje_feitas: 2, hoje_total: 3, metas_proprias: 1 }]]])
    expect(html).toContain('IA de engajamento')
    expect(html).toContain('Ligada')
    expect(html).toContain('Desligar rotina')
    expect(html).toContain('Rodar agora')
    expect(html).toContain('manhã 09:10, meio do dia 12:25, fim do dia 18:05')
    expect(html).toContain('Revisão (1)')
    expect(html).toContain('Beto Obras')
    expect(html).toContain('Aprovar e enviar')
    expect(html).toContain('Mensagens de hoje')
    expect(html).toContain('Lida')
    expect(html).toContain('Modelos de mensagem')
    expect(html).toContain('Tem disputa hoje')
    expect(html).toContain('Pausado')
    expect(html).toContain('4 enviadas · 1 lidas (25%)')
    expect(html).toContain('Últimos 7 dias')
    expect(html).toContain('Competidor · 340 pts · 5 dia(s) seguidos · hoje 2/3 · 1 meta(s) própria(s)')
  })

  it('desligada, explica que nada sai sozinho e oferece ligar', () => {
    const html = render([[['engajamento-config'], { ...config, ativo: false }], [['admin-orgs'], []], [['engajamento-painel'], { ...painel, hoje: [] }]])
    expect(html).toContain('Desligada, nada sai sozinho')
    expect(html).toContain('Ligar rotina diária')
    expect(html).not.toContain('Revisão (')
  })
})
