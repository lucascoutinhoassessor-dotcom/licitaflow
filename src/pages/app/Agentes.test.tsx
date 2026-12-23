import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Agentes from './Agentes'

const { recursos, lista, estados, etiquetas } = vi.hoisted(() => ({
  etiquetas: { dados: {} as Record<string,string> },
  recursos: { valores: {} as Record<string, string> },
  lista: { carregar: vi.fn(() => ({ data: [{ id: 'processo-1', objeto: 'Compra de teste', pncp_controle: '11222333000144-1-000045/2026' }] })) },
  estados: { avisos: {} as Record<string, unknown>, erro: false },
}))
vi.mock('@/hooks/useModulos', async () => {
  const { etiquetaLiberada } = await import('@/lib/etiquetasFuncionalidades')
  return {
    useRecursos: () => ({ estado: (id: string) => recursos.valores[id] ?? 'liberado' }),
    useEtiquetasFuncionalidades: () => (id: string) => etiquetaLiberada(etiquetas.dados, recursos.valores, id),
  }
})
vi.mock('@/hooks/useAcessoCentral', () => ({ useAcessoCentral: () => ({ permitido: false }) }))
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
  etiquetas.dados = {}
  estados.avisos = {}
  estados.erro = false
  lista.carregar.mockClear()
})

describe('liberação individual na Central de assistentes', () => {
  it.each(casos)('respeita o estado de %s sem bloquear os demais cartões', (id, nome, acao, rota) => {
    expect(tela()).toContain(`href="${rota}"`)
    recursos.valores[id] = 'em_breve'
    const breve = tela()
    expect(breve).toContain(`<span class="min-w-0 break-words">${nome}</span>`)
    expect(breve).toMatch(/<span class="[^"]*amber[^"]*">Em breve<\/span>/)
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

describe('etiquetas configuradas pelo Master nos cartões', () => {
  const selo = (html: string, nome: string) => [...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)]
    .find(([, titulo]) => titulo.includes('>'+nome+'</span>'))?.[1]

  it.each(casos)('coloca somente no cartão da funcionalidade %s', (id, nome) => {
    recursos.valores[id] = 'liberado'
    etiquetas.dados[id] = 'beta'
    const html = tela()
    expect(selo(html,nome)).toContain('>Beta<')
    expect(html.match(/>Beta</g)).toHaveLength(1)
  })

  it('mostra a etiqueta do módulo somente no título e a individual somente no cartão', () => {
    recursos.valores = { agentes:'liberado', 'recurso-agente-sentinela':'liberado' }
    etiquetas.dados = { agentes:'beta' }
    expect(tela().match(/<h1[^>]*>(.*?)<\/h1>/)?.[1]).toContain('>Beta<')
    expect(tela().match(/>Beta</g)).toHaveLength(1)
    expect(selo(tela(),'Sentinela')).not.toContain('>Beta<')
    etiquetas.dados['recurso-agente-sentinela']='beta'
    expect(tela().match(/>Beta</g)).toHaveLength(2)
    expect(selo(tela(),'Sentinela')).toContain('>Beta<')
    expect(selo(tela(),'Radar de oportunidades')).not.toContain('>Beta<')
    recursos.valores.agentes='em_breve'
    expect(tela().match(/<h1[^>]*>(.*?)<\/h1>/)?.[1]).not.toContain('>Beta<')
    expect(selo(tela(),'Sentinela')).toContain('>Beta<')
  })

  it('prioriza o atalho Jurídico, aceita a etiqueta de seu módulo e não herda o selo da grade ou da Impugnação', () => {
    recursos.valores = { juridico:'liberado', agentes:'liberado', 'recurso-juridico-impugnacao':'liberado', 'recurso-agente-juridico':'liberado' }
    etiquetas.dados = { juridico:'beta', agentes:'novo', 'recurso-juridico-impugnacao':'novo' }
    expect(selo(tela(),'Jurídico')).toContain('>Beta<')
    expect(tela().match(/>Novo</g)).toHaveLength(1)
    expect(selo(tela(),'Jurídico')).not.toContain('>Novo<')
    etiquetas.dados['recurso-agente-juridico']='novo'
    expect(selo(tela(),'Jurídico')).toContain('>Novo<')
    expect(tela()).not.toContain('>Beta<')
  })

  it('omite etiquetas ausentes, inválidas, não confirmadas, em breve e ocultas', () => {
    etiquetas.dados = { 'recurso-agente-radar':'beta', 'recurso-agente-sentinela':'novo',
      'recurso-agente-termometro':'beta','recurso-agente-cotador':'valor-inesperado' }
    recursos.valores = { 'recurso-agente-radar':'em_breve', 'recurso-agente-sentinela':'oculto', 'recurso-agente-cotador':'liberado' }
    expect(tela()).not.toMatch(/>(Beta|Novo)</)
    expect(tela()).toContain('Em breve')
    expect(tela()).not.toContain('href="/app/agentes/radar"')
  })
})
