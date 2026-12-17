import { describe, expect, it } from 'vitest'
import { avaliarData, lerBasesPublicadas, maisRecente, avaliarRotina, avaliarSentinela, contarProblemas, intervaloMinutos, textoAgenda, type Rotina, type SentinelaStatus } from './rotinas'

const agora = Date.parse('2026-12-11T15:00:00Z')
const ha = (min: number) => new Date(agora - min * 60_000).toISOString()
const rotina = (x: Partial<Rotina>): Rotina => ({ nome: 'licitaflow-sentinela', agenda: '* * * * *', ativo: true, ultima_inicio: ha(1), ultima_fim: ha(1), ultimo_status: 'succeeded', ultima_mensagem: null, execucoes_24h: 1440, falhas_24h: 0, ultima_falha: null, mensagem_falha: null, ...x })
const sent = (x: Partial<SentinelaStatus>): SentinelaStatus => ({ ativa: true, vigiados: 10, verificados_24h: 10, nunca_verificados: 0, atrasados: 0, com_falha: 0, ultima_verificacao: ha(5), ultimo_erro: null, eventos_24h: 2, eventos_7d: 9, ultimo_evento: ha(60), ...x })

describe('agenda das rotinas', () => {
  it('entende as agendas usadas pela plataforma', () => {
    expect(intervaloMinutos('30 seconds')).toBe(0.5)
    expect(intervaloMinutos('* * * * *')).toBe(1)
    expect(intervaloMinutos('*/10 * * * *')).toBe(10)
    expect(intervaloMinutos('17 * * * *')).toBe(60)
    expect(intervaloMinutos('0 10 * * *')).toBe(1440)
    expect(intervaloMinutos('0 3-9 * * *')).toBe(1440)
    expect(intervaloMinutos('0 9 * * 1')).toBe(7 * 1440)
    expect(intervaloMinutos('0 0 1 * *')).toBeNull()
  })
  it('escreve a agenda em português, com o horário de Brasília', () => {
    expect(textoAgenda('30 seconds')).toBe('a cada 30 s')
    expect(textoAgenda('*/5 * * * *')).toBe('a cada 5 min')
    expect(textoAgenda('0 10 * * *')).toBe('todo dia às 07:00 (Brasília)')
    expect(textoAgenda('0 9 * * 1')).toBe('uma vez por semana')
  })
})

describe('situação das rotinas', () => {
  it('em dia, com falhas recentes, falhando e parada', () => {
    expect(avaliarRotina(rotina({}), agora).situacao).toBe('ok')
    expect(avaliarRotina(rotina({ falhas_24h: 3 }), agora)).toEqual({ situacao: 'atencao', texto: '3 falha(s) nas últimas 24 h' })
    expect(avaliarRotina(rotina({ ultimo_status: 'failed' }), agora).situacao).toBe('falha')
    expect(avaliarRotina(rotina({ ultima_inicio: ha(45) }), agora).texto).toMatch(/Parada/)
    expect(avaliarRotina(rotina({ ultima_inicio: null }), agora).situacao).toBe('falha')
    expect(avaliarRotina(rotina({ ativo: false }), agora).texto).toBe('Desligada')
  })
  it('diária tolera até 26 h; semanal sem histórico do dia fica neutra', () => {
    expect(avaliarRotina(rotina({ agenda: '0 10 * * *', ultima_inicio: ha(25 * 60) }), agora).situacao).toBe('ok')
    expect(avaliarRotina(rotina({ agenda: '0 10 * * *', ultima_inicio: ha(27 * 60) }), agora).situacao).toBe('falha')
    expect(avaliarRotina(rotina({ agenda: '0 9 * * 1', ultima_inicio: null }), agora).situacao).toBe('neutro')
  })
})

describe('Sentinela', () => {
  it('diz em uma frase se está funcionando', () => {
    expect(avaliarSentinela(sent({}))).toEqual({ situacao: 'ok', texto: 'Funcionando: 10 de 10 edital(is) conferido(s) nas últimas 24 h.' })
    expect(avaliarSentinela(sent({ atrasados: 1, com_falha: 2 })).situacao).toBe('atencao')
    expect(avaliarSentinela(sent({ atrasados: 6 })).situacao).toBe('falha')
    expect(avaliarSentinela(sent({ ativa: false })).situacao).toBe('falha')
    expect(avaliarSentinela(sent({ vigiados: 0, verificados_24h: 0 })).situacao).toBe('neutro')
  })
  it('rotina parada derruba a Sentinela, e o selo do menu conta uma vez', () => {
    const parada = rotina({ ultima_inicio: '2026-01-01T00:00:00Z' })
    expect(avaliarSentinela(sent({}), parada).situacao).toBe('falha')
    expect(contarProblemas({ gerado_em: '', rotinas: [parada], sentinela: sent({}) })).toBe(1)
    expect(contarProblemas({ gerado_em: '', rotinas: [], sentinela: sent({ ativa: false }) })).toBe(1)
    expect(contarProblemas(undefined)).toBe(0)
  })
})

describe('idade das bases', () => {
  it('em dia, atenção e parada conforme o prazo', () => {
    expect(avaliarData('2026-12-01', 35, agora)).toBe('ok')
    expect(avaliarData('2026-10-15', 35, agora)).toBe('atencao')
    expect(avaliarData('2026-06-01', 35, agora)).toBe('falha')
    expect(avaliarData(null, 35, agora)).toBe('falha')
  })
})

describe('datas ao vivo das bases', () => {
  it('fica com a data mais recente entre site publicado e carga do banco', () => {
    expect(maisRecente('2026-12-12', '2026-12-04')).toBe('2026-12-12')
    expect(maisRecente('2026-11-20', '2026-12-17T22:03:06Z')).toBe('2026-12-17T22:03:06Z')
    expect(maisRecente(null, undefined)).toBeNull()
  })
  it('relê a publicação atual e cai nas datas do build se o arquivo faltar', async () => {
    const novo = { mercado: { ate: '2026-12-16', meses: ['2026-12'] }, pca: null, empresas: null }
    const ok = (async () => new Response(JSON.stringify(novo))) as unknown as typeof fetch
    expect(await lerBasesPublicadas(ok)).toEqual(novo)
    const falha = (async () => new Response('x', { status: 404 })) as unknown as typeof fetch
    expect(await lerBasesPublicadas(falha)).toBe(__BASES_ESTATICAS__)
  })
})
