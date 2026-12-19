import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PlanoHoje } from '@/lib/planoHoje'

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getSession: vi.fn() } }, mensagemErro: (e: unknown) => String(e) }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => ({ org: { id: 'o1' } }) }))

const { TelaMetas } = await import('./Metas')
const { podeMudarMeta, podeRegistrar } = await import('@/lib/planoHoje')
const { PainelRotina } = await import('@/components/RotinaPessoal')
const { CartaoPlano } = await import('@/components/PlanoDeHoje')

const plano: PlanoHoje = {
  ativo: true, dia: '2026-12-14', feitas: 2, total: 4, pontos_dia: 20, pontos: 340, sequencia: 5, pode_editar: true,
  nivel: { nivel: 3, nome: 'Competidor', minimo: 300, proximo: 700, proximo_nome: 'Estrategista' },
  metas: [
    { id: 'prazos_hoje', titulo: 'Cumprir o prazo de hoje', indicador: 'prazos_hoje', alvo: 1, feito: 1, feita: true, link: '/app/prazos' },
    { id: 'oportunidades', titulo: 'Decidir 3 oportunidades do Radar', indicador: 'oportunidades', alvo: 3, feito: 1, feita: false, link: '/app/agentes/radar' },
    { id: 'documentos', titulo: 'Renovar um documento que está vencendo', indicador: 'documentos', alvo: 1, feito: 1, feita: true, link: '/app/documentos' },
  ],
  minhas: [
    { id: 'm1', titulo: 'Um edital novo por dia', indicador: 'processos', alvo: 1, periodo: 'dia', feito: 0, batida: false, pontos: 15 },
    { id: 'm2', titulo: 'Dez oportunidades na semana', indicador: 'oportunidades', alvo: 10, periodo: 'semana', feito: 4, batida: false, pontos: 30 },
  ],
  mentoria: [{ id: 'x1', titulo: 'Dois processos novos no mês', indicador: 'processos', alvo: 2, periodo: 'mes', feito: 2, batida: true, pontos: 30 }],
  historico: [{ dia: '2026-12-11', feitas: 3, total: 3, pontos: 50 }, { dia: '2026-12-14', feitas: 2, total: 4, pontos: 20 }],
  conquistas: [{ titulo: 'Dois processos novos no mês', pontos: 30, dia: '2026-12-10' }],
}

const render = (el: React.ReactElement) => renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider></MemoryRouter>)

describe('Metas e pontos', () => {
  it('cartão do Painel: nível, pontos, sequência e as metas do dia', () => {
    const html = render(<CartaoPlano plano={plano} />)
    expect(html).toContain('Plano de hoje')
    expect(html).toContain('2 de 4 metas cumpridas')
    expect(html).toContain('Nível 3 · Competidor')
    expect(html).toContain('340 pontos')
    expect(html).toContain('5 dias seguidos')
    expect(html).toContain('Decidir 3 oportunidades do Radar')
    expect(html).toContain('1/3')
    expect(html).toContain('Meta sua · 15 pontos')
    expect(html).toContain('href="/app/metas"')
  })

  it('página: plano, metas próprias com edição, Mentoria, histórico e regras de pontos', () => {
    const html = render(<TelaMetas plano={plano} org="o1" />)
    expect(html).toContain('Metas e pontos')
    expect(html).toContain('faltam 360 pontos para Estrategista')
    expect(html).toContain('Metas da equipe')
    expect(html).toContain('Nova meta')
    expect(html).toContain('Encerrar a meta Dez oportunidades na semana')
    expect(html).toContain('Metas da Mentoria')
    expect(html).toContain('Dois processos novos no mês')
    expect(html).toContain('Últimos 14 dias')
    expect(html).toContain('Como ganhar pontos')
    expect(html).toContain('Mestre das licitações')
  })

  it('leitor vê as metas, mas não cria nem edita', () => {
    const html = render(<TelaMetas plano={{ ...plano, pode_editar: false }} org="o1" />)
    expect(html).not.toContain('Nova meta')
    expect(html).not.toContain('Encerrar a meta')
  })

  it('equipe: responsável, valor em reais, automático e manual separados, registro identificado', () => {
    const equipe: PlanoHoje = {
      ...plano, pode_atribuir: false, eu: 'u-diego',
      membros: [{ id: 'u-diego', nome: 'Diego Lima', papel: 'membro' }, { id: 'u-bruna', nome: 'Bruna Souza', papel: 'owner' }],
      minhas: [
        { id: 'g1', titulo: 'Diego: 2 avanços no trimestre', indicador: 'avancos', alvo: 2, periodo: 'trimestre', feito: 2, realizado: 2, auto: 1, manual: 1, repetidos: 1, batida: true, pontos: 60,
          responsavel_id: 'u-diego', responsavel: 'Diego Lima', unidade: 'quantidade', fonte: 'mista', regra: 'responsavel', criada_por: 'u-bruna' },
        { id: 'g2', titulo: 'R$ 50 mil ganhos no ano', indicador: 'valor_ganho', alvo: 50000, periodo: 'ano', feito: 38500.5, realizado: 38500.5, auto: 38500.5, manual: 0, batida: false, pontos: 120,
          responsavel_id: null, unidade: 'reais', fonte: 'automatica', regra: 'equipe', criada_por: 'u-bruna' },
      ],
      registros: [{ id: 'r1', meta_id: 'g1', quantidade: 1, dia: '2026-12-14', descricao: 'Pregão presencial', processo_id: null, quem: 'Diego Lima', manual: true, pode_excluir: true }],
    }
    const html = render(<TelaMetas plano={equipe} org="o1" />).replace(/\u00a0/g, ' ')
    expect(html).toContain('Você')
    expect(html).toContain('Só o que o responsável fizer')
    expect(html).toContain('App: 1')
    expect(html).toContain('Manual: 1')
    expect(html).toContain('1 registro(s) manual(is) ignorado(s): o app já contou')
    expect(html).toContain('R$ 38.500,50 de R$ 50.000,00')
    expect(html).toContain('Pregão presencial')
    expect(html).toContain('>manual<')
    expect(html).toContain('Registrar manual')
    expect(html).not.toContain('Editar a meta Diego: 2 avanços no trimestre')
    expect(podeMudarMeta(equipe, equipe.minhas![0])).toBe(false)
    expect(podeRegistrar(equipe, equipe.minhas![0])).toBe(true)
    expect(podeRegistrar(equipe, equipe.minhas![1])).toBe(false)
    expect(podeMudarMeta({ ...equipe, pode_atribuir: true }, equipe.minhas![0])).toBe(true)
  })

  it('rotina pessoal: horários, fuso, aviso de rotina desligada e prévia só do que falta', () => {
    const html = render(<PainelRotina dados={{
      liberada: false, dias: [1, 2, 3, 4, 5], ativo: true, fuso: 'America/Manaus', planejamento: '08:00', acompanhamento: null, revisao: '17:30',
      semana: true, sexta: false, mes: true, ultimas: [],
      previa: [{ momento: 'planejamento', mensagem: { titulo: 'Seu plano para hoje', texto: '2 metas para hoje: A; B.', link: '/app/metas' } }, { momento: 'acompanhamento', mensagem: null }],
    }} />)
    expect(html).toContain('Minha rotina de metas')
    expect(html).toContain('A plataforma ainda não ligou a rotina pessoal')
    expect(html).toContain('value="America/Manaus" selected')
    expect(html).toContain('value="17:30"')
    expect(html).toContain('Seu plano para hoje')
    expect(html).not.toContain('Acompanhamento</span>')
  })
})
