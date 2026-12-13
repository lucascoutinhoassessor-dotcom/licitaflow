import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Agentes from './Agentes'

const { recursos, lista, estados } = vi.hoisted(() => ({
  recursos: { valores: {} as Record<string, string> },
  lista: { carregar: vi.fn(() => ({ data: [{ id: 'processo-1', objeto: 'Compra de teste', pncp_controle: '11222333000144-1-000045/2026' }] })) },
  estados: { avisos: {} as Record<string, unknown>, erro: false },
}))
vi.mock('@/hooks/useModulos', () => ({ useRecursos: () => ({ estado: (id: string) => recursos.valores[id] ?? 'liberado' }) }))
vi.mock('@/hooks/useDados', () => ({ useLista: lista.carregar }))
vi.mock('@/hooks/useEstadosAgentes', () => ({
  useEstadosAgentes: () => ({ data: estados.avisos, isError: estados.erro, refetch: vi.fn() }),
}))

function tela() {
  return renderToStaticMarkup(<StaticRouter location="/app/agentes"><Agentes /></StaticRouter>)
}

const casos = [
  ['recurso-agente-sentinela', 'Sentinela', 'Ver acompanhamento', '/app/agentes/sentinela'],
  ['recurso-agente-radar', 'Radar de oportunidades', 'Ver oportunidades', '/app/agentes/radar'],
  ['recurso-agente-cotador', 'Estudo de preços', 'Pesquisar preços', '/app/agentes/cotador'],
  ['recurso-fornecedores-ia', 'Fornecedores com IA', 'Encontrar fornecedores', '/app/agentes/fornecedores'],
  ['recurso-agente-leitor', 'Leitor de editais', 'Analisar edital', '/app/agentes/leitor'],
  ['recurso-agente-juridico', 'Jurídico', 'Abrir Jurídico', '/app/juridico/impugnacao'],
  ['recurso-agente-termometro', 'Saúde financeira do órgão', 'Consultar órgão', '/app/agentes/termometro'],
]

beforeEach(() => {
  recursos.valores = {}
  estados.avisos = {}
  estados.erro = false
  lista.carregar.mockClear()
})

describe('liberação individual na Central de assistentes', () => {
  it.each(casos)('respeita o estado de %s sem bloquear os demais cartões', (id, nome, acao, rota) => {
    expect(tela()).toContain(`href="${rota}"`)
    recursos.valores[id] = 'em_breve'
    const breve = tela()
    expect(breve).toContain(`>${nome}</h2>`)
    expect(breve).toContain('Em breve')
    expect(breve).not.toContain(`href="${rota}"`)
    expect(breve).not.toContain(acao)

    recursos.valores[id] = 'oculto'
    const oculto = tela()
    expect(oculto).not.toContain(`>${nome}</h2>`)
    expect(oculto).not.toContain(`href="${rota}"`)
    expect(oculto).not.toContain('Em breve')
    expect(oculto).toContain(id === 'recurso-agente-radar' ? 'Ver acompanhamento' : 'Ver oportunidades')
  })

  it('mantém o cabeçalho sem os controles de preferências e conserva os sete ícones', () => {
    const html = tela()
    expect(html).not.toMatch(/Pausar animações|Retomar animações|Notificações/)
    expect(html.match(/data-tom=/g)).toHaveLength(7)
    expect(html).toContain('data-animacoes="ativas"')
  })

  it('abre o leitor em página própria sem depender do Localizar edital de Oportunidades', () => {
    recursos.valores['recurso-localizar-edital'] = 'oculto'
    const html = tela()
    expect(html).toContain('href="/app/agentes/leitor"')
    expect(html).not.toContain('id="leitor-entrada"')
    expect(html).not.toContain('Escolher entre meus processos')
    expect(lista.carregar).not.toHaveBeenCalled()
  })

  it('preserva alertas e indisponibilidade da consulta, sem ligar a rota desabilitada da Sentinela', () => {
    recursos.valores['recurso-agente-sentinela'] = 'em_breve'
    estados.avisos = { a: { sentinela: { estado: 'falha' }, radar: { estado: 'na_fila' } } }
    const html = tela()
    expect(html).toContain('acompanhamento(s) precisam de atenção')
    expect(html).toContain('na fila')
    expect(html).not.toContain('href="/app/agentes/sentinela"')
    estados.erro = true
    expect(tela()).toContain('Não foi possível atualizar o estado dos agentes.')
  })
})
