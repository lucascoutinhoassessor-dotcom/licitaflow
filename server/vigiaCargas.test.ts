import { describe, expect, it } from 'vitest'
import { CARGAS, avaliarCarga, vigiarCargas } from './vigiaCargas.js'

const [mercado, derrotas] = CARGAS
const run = (created_at: string, conclusion: string | null, status = 'completed', event = 'schedule') =>
  ({ created_at, updated_at: created_at, conclusion, status, event, html_url: 'https://github.com/x/runs/1' })

describe('horário esperado', () => {
  it('mercado: 06:23 de Brasília de hoje, ou de ontem antes disso', () => {
    expect(mercado.esperado(new Date('2026-12-12T10:00:00Z')).toISOString()).toBe('2026-12-12T09:23:00.000Z')
    expect(mercado.esperado(new Date('2026-12-12T09:00:00Z')).toISOString()).toBe('2026-12-11T09:23:00.000Z')
  })
  it('derrotas: o último domingo às 15:17 de Brasília', () => {
    expect(derrotas.esperado(new Date('2026-12-12T15:00:00Z')).toISOString()).toBe('2026-12-06T18:17:00.000Z') // sábado
    expect(derrotas.esperado(new Date('2026-12-13T18:00:00Z')).toISOString()).toBe('2026-12-06T18:17:00.000Z') // domingo antes do horário
    expect(derrotas.esperado(new Date('2026-12-13T19:00:00Z')).toISOString()).toBe('2026-12-13T18:17:00.000Z')
  })
})

describe('avaliarCarga', () => {
  const agora = new Date('2026-12-12T11:00:00Z')
  it('ok quando rodou com sucesso desde o horário (ou pouco antes, à mão)', () => {
    expect(avaliarCarga(mercado, [run('2026-12-12T09:40:00Z', 'success')], agora).situacao).toBe('ok')
    expect(avaliarCarga(mercado, [run('2026-12-12T07:00:00Z', 'success', 'completed', 'workflow_dispatch')], agora).situacao).toBe('ok')
  })
  it('uma rodada de ontem não vale para hoje', () => {
    const a = avaliarCarga(mercado, [run('2026-12-11T09:40:00Z', 'success')], agora)
    expect(a.situacao).toBe('disparada')
    expect(a.ultima_ok_em).toBe('2026-12-11T09:40:00Z')
  })
  it('aguarda enquanto roda ou dentro de 1 h do horário', () => {
    expect(avaliarCarga(mercado, [run('2026-12-12T10:30:00Z', null, 'in_progress')], agora).situacao).toBe('aguardando')
    expect(avaliarCarga(mercado, [], new Date('2026-12-12T10:10:00Z')).situacao).toBe('aguardando')
  })
  it('dispara quando o horário passou sem rodar, e de novo depois de uma falha', () => {
    expect(avaliarCarga(mercado, [], agora)).toMatchObject({ situacao: 'disparada', disparar: true })
    expect(avaliarCarga(mercado, [run('2026-12-12T10:41:00Z', 'failure', 'completed', 'workflow_dispatch')], agora)).toMatchObject({ disparar: true })
  })
  it('avisa depois de 2 falhas, mas recupera uma rodada esquecida há mais de 8 h', () => {
    const duas = [run('2026-12-12T10:45:00Z', 'failure'), run('2026-12-12T09:50:00Z', 'failure')]
    expect(avaliarCarga(mercado, duas, agora)).toMatchObject({ situacao: 'atrasada', avisar: true })
    expect(avaliarCarga(mercado, [], new Date('2026-12-13T02:00:00Z'))).toMatchObject({ situacao: 'disparada', disparar: true })
    expect(avaliarCarga(derrotas, [], new Date('2026-12-12T18:00:00Z'))).toMatchObject({ disparar: true })
  })
  it('não sobrepõe execução antiga ainda em andamento', () => {
    expect(avaliarCarga(mercado, [run('2026-12-11T09:40:00Z', null, 'in_progress')], agora)).toMatchObject({ situacao: 'aguardando' })
  })
})

function simular({ token = 'g'.repeat(40), runs = {} as Record<string, unknown[]>, statusRuns = 200, statusDispatch = 204 } = {}) {
  const rpcs: { nome: string; corpo: Record<string, unknown> }[] = []
  const github: string[] = []
  const chamar = async (path: string, op: { body?: string } = {}) => {
    rpcs.push({ nome: path.replace('/rest/v1/rpc/', ''), corpo: JSON.parse(op.body ?? '{}') })
    return null
  }
  const fetcher = (async (url: string, op: { method?: string } = {}) => {
    github.push(`${op.method ?? 'GET'} ${url}`)
    if (op.method === 'POST') return new Response(null, { status: statusDispatch })
    const wf = url.match(/workflows\/([^/]+)\/runs/)?.[1] ?? ''
    return new Response(JSON.stringify({ workflow_runs: runs[wf] ?? [] }), { status: statusRuns })
  }) as unknown as typeof fetch
  return { rpcs, github, executar: (agora: Date) => vigiarCargas({ token: 'a'.repeat(64), chamar, env: { GITHUB_VIGIA_TOKEN: token }, fetcher, agora }) }
}

describe('vigiarCargas', () => {
  it('confere as duas cargas, dispara a atrasada e registra', async () => {
    const s = simular({ runs: { 'atualizar-derrotas.yml': [run('2026-12-12T10:46:00Z', 'success', 'completed', 'workflow_dispatch')] } })
    const r = await s.executar(new Date('2026-12-12T11:00:00Z'))
    expect(r.cargas?.map(c => c.situacao)).toEqual(['disparada', 'ok'])
    expect(s.github).toContain('POST https://api.github.com/repos/lucascoutinhoassessor-dotcom/licitaflow/actions/workflows/atualizar-mercado.yml/dispatches')
    expect(s.rpcs.map(x => x.nome)).toEqual(['lembretes_autorizar', 'vigia_cargas_registrar'])
  })
  it('avisa os masters quando o GitHub recusa o disparo', async () => {
    const s = simular({ statusDispatch: 403 })
    await s.executar(new Date('2026-12-12T11:00:00Z'))
    const aviso = s.rpcs.find(x => x.nome === 'vigia_cargas_avisar')
    expect(aviso?.corpo).toMatchObject({ p_chave: 'vigia:mercado:2026-12-12T09', p_titulo: 'Carga atrasada: Análise de mercado (carga diária)' })
  })
  it('sem token ou com token recusado: registra "sem acesso" e avisa, sem conferir nada', async () => {
    for (const s of [simular({ token: '' }), simular({ statusRuns: 401 })]) {
      const r = await s.executar(new Date('2026-12-12T11:00:00Z'))
      expect(r.situacao).toBe('sem_acesso')
      expect(s.rpcs.map(x => x.nome)).toEqual(['lembretes_autorizar', 'vigia_cargas_registrar', 'vigia_cargas_avisar'])
      expect(s.rpcs[2].corpo.p_chave).toBe('vigia:github:2026-12-12')
    }
  })
})
