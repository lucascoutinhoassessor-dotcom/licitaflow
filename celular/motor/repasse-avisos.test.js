import { describe, expect, it, vi } from 'vitest'
import { criarRepasseDoSino, modoDeRepasse } from './repasse-avisos.js'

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
