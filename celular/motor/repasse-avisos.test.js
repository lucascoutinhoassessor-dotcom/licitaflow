import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { consultarPaginaDeAvisos, criarRepasseDoSino, modoDeRepasse } from './repasse-avisos.js'

const ponte = (instalado) => ({ notificar: vi.fn(), temAppLicitaforce: () => instalado })
describe('escolha do app para os avisos', () => {
  it('repassa quando o APK normal não existe ou a permissão está negada no Android 13+', () => {
    expect(modoDeRepasse(ponte(false), { avisosAppNormal: 'ausente', notificacoes: true })).toBe('ausente')
    expect(modoDeRepasse(ponte(true), { avisosAppNormal: 'bloqueado', notificacoes: true })).toBe('bloqueado')
  })
  it('não duplica quando permitido, desconhecido ou com o próprio Sentinela bloqueado', () => {
    for (const avisosAppNormal of ['permitido', 'desconhecido', 'valor-inesperado']) {
      expect(modoDeRepasse(ponte(true), { avisosAppNormal, notificacoes: true })).toBeNull()
    }
    expect(modoDeRepasse(ponte(true), { avisosAppNormal: 'bloqueado', notificacoes: false })).toBeNull()
    expect(modoDeRepasse(ponte(true), { avisosAppNormal: 'bloqueado', notificacoes: true, canalAvisos: false })).toBeNull()
  })
  it('preserva a regra dos APKs antigos', () => {
    expect(modoDeRepasse(ponte(false), {})).toBe('ausente')
    expect(modoDeRepasse(ponte(true), {})).toBeNull()
    expect(modoDeRepasse({ notificar: vi.fn() }, null)).toBeNull()
    expect(modoDeRepasse({ notificar: vi.fn(), temAppLicitaforce: () => { throw Error('ponte') } }, null)).toBeNull()
  })
})

function cenario() {
  const s = { escopo: { usuario: 'user-a', org: 'org-a' }, modo: 'bloqueado', agora: '2026-01-01T00:00:00Z' }
  const estado = new Map()
  const consultar = vi.fn()
  const notificar = vi.fn()
  const repassar = criarRepasseDoSino({
    escopo: () => s.escopo, modo: () => s.modo, agora: () => s.agora,
    ler: (chave, padrao) => estado.get(chave) ?? padrao,
    gravar: (chave, valor) => estado.set(chave, valor),
    consultar, notificar,
  })
  return { s, estado, consultar, notificar, repassar }
}
const novo = { id: '1', titulo: 'Teste', mensagem: 'Alerta', created_at: '2026-01-01T00:01:00Z' }
describe('repasse no Sentinela', () => {
  it('não perde um aviso recusado pelo Android nem repete os já aceitos', async () => {
    const x = cenario()
    await x.repassar()
    const segundo = { ...novo, id: '2', created_at: '2026-01-01T00:02:00Z' }
    x.consultar.mockResolvedValueOnce({ data: [novo, segundo], error: null }).mockResolvedValue({ data: [segundo], error: null })
    x.notificar.mockReturnValueOnce(true).mockReturnValueOnce(false).mockReturnValue(true)
    await x.repassar()
    expect(x.estado.get('avisosRepasse:user-a:org-a').ultimoId).toBe('1')
    await x.repassar()
    expect(x.consultar).toHaveBeenLastCalledWith({ usuario: 'user-a', org: 'org-a', desde: novo.created_at, ultimoId: '1' })
    expect(x.estado.get('avisosRepasse:user-a:org-a').ultimoId).toBe('2')
    expect(x.notificar).toHaveBeenCalledTimes(3)
  })
  it('inicia agora, limita ao escopo, notifica uma vez e avança o cursor', async () => {
    const x = cenario()
    await x.repassar()
    expect(x.consultar).not.toHaveBeenCalled()
    x.consultar.mockResolvedValue({ data: [novo, novo], error: null })
    await x.repassar()
    expect(x.consultar).toHaveBeenCalledWith({ usuario: 'user-a', org: 'org-a', desde: x.s.agora })
    expect(x.notificar).toHaveBeenCalledTimes(1)
    expect(x.notificar).toHaveBeenCalledWith('Teste', 'Alerta', 'lf-1')
    expect(x.estado.get('avisosRepasse:user-a:org-a').desde).toBe(novo.created_at)
  })
  it('ignora consulta em curso se trocar usuário ou organização', async () => {
    for (const outro of [{ usuario: 'user-b', org: 'org-a' }, { usuario: 'user-a', org: 'org-b' }, null]) {
      const x = cenario()
      await x.repassar()
      let resolver
      x.consultar.mockReturnValue(new Promise((ok) => { resolver = ok }))
      const pendente = x.repassar()
      x.s.escopo = outro
      resolver({ data: [novo], error: null })
      await pendente
      expect(x.notificar).not.toHaveBeenCalled()
      expect(x.estado.get('avisosRepasse:user-a:org-a').desde).toBe(x.s.agora)
    }
  })
  it('não reavisa histórico ao iniciar novo fallback e não roda duas consultas juntas', async () => {
    const x = cenario()
    await x.repassar()
    let resolver
    x.consultar.mockReturnValue(new Promise((ok) => { resolver = ok }))
    const pendente = x.repassar()
    await x.repassar()
    expect(x.consultar).toHaveBeenCalledTimes(1)
    x.s.modo = null
    resolver({ data: [novo], error: null })
    await pendente
    expect(x.notificar).not.toHaveBeenCalled()
    x.s.modo = 'bloqueado'
    x.s.agora = '2026-01-01T00:04:00Z'
    await x.repassar()
    expect(x.consultar).toHaveBeenCalledTimes(1)
    expect(x.estado.get('avisosRepasse:user-a:org-a').desde).toBe(x.s.agora)
  })
})

const usuario = '11111111-1111-1111-1111-111111111111'
const org = '22222222-2222-2222-2222-222222222222'
const hora = '2026-01-01T00:01:00.123456+00:00'
const idDe = (i) => `33333333-3333-3333-3333-${String(i).padStart(12, '0')}`

it('repassa os 21 avisos do mesmo instante em dois lotes e não repete', async () => {
  const x = cenario()
  const lote = Array.from({ length: 21 }, (_, i) => ({ ...novo, id: idDe(i), created_at: hora }))
  x.consultar.mockImplementation(async ({ desde, ultimoId }) => ({
    data: lote.filter(n => n.created_at > desde || (n.created_at === desde && n.id > ultimoId)).slice(0, 20),
    error: null,
  }))
  await x.repassar()
  await x.repassar()
  expect(x.notificar).toHaveBeenCalledTimes(20)
  await x.repassar()
  expect(x.consultar).toHaveBeenLastCalledWith({ usuario: 'user-a', org: 'org-a', desde: hora, ultimoId: idDe(19) })
  expect(x.notificar).toHaveBeenLastCalledWith('Teste', 'Alerta', 'lf-' + idDe(20))
  await x.repassar()
  expect(x.notificar).toHaveBeenCalledTimes(21)
})

it('Retry: se a consulta rejeitar, solta o ciclo sem avançar o cursor', async () => {
  const x = cenario()
  await x.repassar()
  x.consultar.mockRejectedValueOnce(new Error('sem conexão')).mockResolvedValueOnce({ data: [novo], error: null })
  await expect(x.repassar()).resolves.toBeUndefined()
  expect(x.estado.get('avisosRepasse:user-a:org-a').desde).toBe(x.s.agora)
  await x.repassar()
  expect(x.notificar).toHaveBeenCalledTimes(1)
})

it('o driver mantém org e audiência no mesmo filtro composto e preserva microssegundos', async () => {
  const f = vi.fn(async () => new Response('[]', { status: 200 }))
  const sb = createClient('https://db.example', 'chave-somente-teste', { global: { fetch: f } })
  await consultarPaginaDeAvisos(sb, { usuario, org, desde: hora })
  await consultarPaginaDeAvisos(sb, { usuario, org, desde: hora, ultimoId: idDe(19) })
  const consultas = f.mock.calls.map(([url]) => new URL(String(url)).searchParams)
  expect(consultas[0].get('or')).toBe(`(user_id.is.null,user_id.eq.${usuario})`)
  expect(consultas[0].get('created_at')).toBe(`gt.${hora}`)
  expect(consultas[1].get('or')).toBe(`(and(or(user_id.is.null,user_id.eq.${usuario}),or(created_at.gt.${hora},and(created_at.eq.${hora},id.gt.${idDe(19)}))))`)
  for (const consulta of consultas) {
    expect(consulta.get('org_id')).toBe(`eq.${org}`)
    expect(consulta.get('order')).toBe('created_at.asc,id.asc')
    expect(consulta.get('limit')).toBe('20')
  }
  const invalido = consultarPaginaDeAvisos(sb, { usuario, org, desde: hora, ultimoId: '1),user_id.not.is.null' })
  expect(invalido.error).toBeInstanceOf(Error)
  expect(f).toHaveBeenCalledTimes(2)
})
