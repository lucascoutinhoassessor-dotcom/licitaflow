import { describe, expect, it } from 'vitest'
import { caminhoDaNotificacao, itensDaTela, notificacoesDosItens, notificacoesExcedentes, planoDaBarra } from './sinoSincronia'

const radar = { tipo: 'mensagem' as const, link: '/app/agentes/radar', id: 'r' }
const sentinela = { tipo: 'mensagem' as const, link: '/app/processos/123e4567-e89b-12d3-a456-426614174000', id: 's' }
const aviso = { tipo: 'aviso' as const, link: null, id: 'a' }
const geral = { tipo: 'mensagem' as const, link: '/app', id: 'g' }

describe('sincronia entre sino e barra do celular', () => {
  it('push aberto marca só os itens da tela dele', () => {
    expect(itensDaTela([radar, sentinela, aviso], '/app/agentes/radar')).toEqual([radar])
    expect(itensDaTela([radar, aviso], '/app/avisos')).toEqual([aviso])
    expect(itensDaTela([radar, geral], '/app/agentes/radar/')).toEqual([radar])
  })

  it('a tela inicial não marca nada', () => {
    expect(itensDaTela([geral, radar], '/app')).toEqual([])
  })

  it('lê o caminho da notificação, só do próprio site', () => {
    const o = 'https://licitaforce-app.vercel.app'
    expect(caminhoDaNotificacao('/app/agentes/radar', o)).toBe('/app/agentes/radar')
    expect(caminhoDaNotificacao(`${o}/app/avisos?de=push`, o)).toBe('/app/avisos')
    expect(caminhoDaNotificacao('https://outro.exemplo/app/avisos', o)).toBeNull()
    expect(caminhoDaNotificacao(undefined, o)).toBeNull()
  })

  it('marcar no sino fecha na barra só as notificações daquelas telas', () => {
    const o = 'https://licitaforce-app.vercel.app'
    const barra = [{ data: { url: '/app/agentes/radar' } }, { data: { url: '/app/avisos' } }, { data: { url: '/app' } }, { data: null }]
    expect(notificacoesDosItens(barra, [radar], o)).toEqual([barra[0]])
    expect(notificacoesDosItens(barra, [aviso, geral], o)).toEqual([barra[1]])
  })
  it('comunicado identificado só fecha o próprio aviso, sem fechar outro da mesma tela',()=>{
    const barra=[{data:{url:'/app/avisos',aviso:'a'}},{data:{url:'/app/avisos',aviso:'outro'}}]
    expect(notificacoesDosItens(barra,[aviso],'https://licitaforce-app.vercel.app')).toEqual([barra[0]])
  })
})

describe('barra do celular espelha o sino', () => {
  const o = 'https://licitaforce.com.br'
  const t = (n: number) => 1000 + n
  it('fecha o que já foi lido e deixa o número igual ao do sino', () => {
    const barra = [
      { timestamp: t(4), data: { url: '/app/agentes/radar' } },
      { timestamp: t(3), data: { url: '/app/avisos', aviso: 'a' } },
      { timestamp: t(2), data: { url: '/app/agentes/radar' } },
      { timestamp: t(1), data: { url: '/app/processos/x' } },
    ]
    // Sino: 1 do Radar e o aviso "a" não lidos → fica a do Radar mais nova e o aviso.
    expect(notificacoesExcedentes(barra, [radar, aviso], 2, true, 5000, o)).toEqual([barra[2], barra[3]])
  })
  it('comunicado já lido sai mesmo havendo outro aviso não lido', () => {
    const barra = [{ timestamp: t(1), data: { url: '/app/avisos', aviso: 'lido' } }]
    expect(notificacoesExcedentes(barra, [aviso], 1, true, 5000, o)).toEqual([barra[0]])
  })
  it('compara a tela sem os filtros do link', () => {
    const comFiltro = { tipo: 'mensagem' as const, link: '/app/oportunidades?q=pneu', id: 'f' }
    const barra = [{ timestamp: t(1), data: { url: '/app/oportunidades?q=pneu' } }]
    expect(notificacoesExcedentes(barra, [comFiltro], 1, true, 5000, o)).toEqual([])
  })
  it('não toca no que chegou depois da consulta do sino', () => {
    const barra = [{ timestamp: 9000, data: { url: '/app/agentes/radar' } }, { timestamp: t(1), data: { url: '/app/agentes/radar' } }]
    expect(notificacoesExcedentes(barra, [], 0, true, 5000, o)).toEqual([barra[1]])
  })
  it('sino com tudo lido limpa a barra', () => {
    const barra = [{ timestamp: t(1), data: { url: '/app' } }, { timestamp: t(2), data: null }]
    expect(notificacoesExcedentes(barra, [], 0, true, 5000, o)).toEqual(barra)
  })
  it('lista incompleta: só aplica o teto, fechando as mais antigas', () => {
    const barra = [1, 2, 3].map((i) => ({ timestamp: t(i), data: { url: `/app/x${i}` } }))
    expect(notificacoesExcedentes(barra, [], 2, false, 5000, o)).toEqual([barra[0]])
  })
})

describe('barra repõe o que está no sino', () => {
  const o = 'https://licitaforce.com.br'
  it('item não lido sem notificação na barra é reposto', () => {
    const barra = [{ timestamp: 1001, data: { url: '/app/agentes/radar' } }]
    const { fechar, repor } = planoDaBarra(barra, [radar, sentinela, aviso], 3, true, 5000, o)
    expect(fechar).toEqual([])
    expect(repor).toEqual([sentinela, aviso])
  })
  it('notificação reposta casa pelo item e sai quando ele é lido', () => {
    const barra = [{ timestamp: 1001, data: { url: '/app/agentes/radar', item: 'mensagem:r' } }]
    expect(planoDaBarra(barra, [radar], 1, true, 5000, o)).toEqual({ fechar: [], repor: [] })
    expect(planoDaBarra(barra, [], 0, true, 5000, o).fechar).toEqual(barra)
    expect(notificacoesDosItens(barra, [radar], o)).toEqual(barra)
  })
  it('não repõe com lista incompleta nem enquanto chega notificação nova', () => {
    expect(planoDaBarra([], [radar], 30, false, 5000, o).repor).toEqual([])
    expect(planoDaBarra([{ timestamp: 9000, data: { url: '/app' } }], [radar], 1, true, 5000, o).repor).toEqual([])
  })
  it('duas notificações da mesma tela para um item só: a mais antiga sai', () => {
    const barra = [{ timestamp: 1001, data: { url: '/app/agentes/radar' } }, { timestamp: 1002, data: { url: '/app/agentes/radar' } }]
    expect(planoDaBarra(barra, [radar], 1, true, 5000, o)).toEqual({ fechar: [barra[0]], repor: [] })
  })
})
