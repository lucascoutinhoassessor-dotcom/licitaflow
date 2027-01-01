import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import * as L from './logica.js'
import { chaveUltimaLeitura, confirmarSinalDeLeitura } from './ciclo-vigia.js'

const C = ['15591105000712026', '16028306001022026', '20004506000162026']
const MIN = 60_000
const fonte = readFileSync(new URL('./painel.js', import.meta.url), 'utf8')
const trecho = fonte.slice(fonte.indexOf('async function lerCompras()'), fonte.indexOf('async function sessaoDe('))

function montar(responder: (codigo: string) => unknown) {
  const guardado = new Map<string, any>()
  const registros: any[] = [], status: string[] = [], pedidos: string[] = []
  const st: any = { org: { id: 'o' }, usuario: { id: 'u' }, aparelhoId: 'a', empresas: [], leituraFalhou: false }
  const sb = {
    rpc: vi.fn(async (nome: string, p: any) => {
      if (nome === 'pav_registrar') registros.push(...p.p_registros)
      return { data: nome === 'sentinela_canais' ? Object.fromEntries(C.map((compra, i) => [i, { compra }])) : null }
    }),
    from: () => ({ select: () => ({ eq: () => ({ eq: async () => ({ data: [] }) }) }) }),
  }
  const lerCompras = runInNewContext(trecho + '\nlerCompras', {
    L, sb, st, Date, crypto, Map, chaveUltimaLeitura, confirmarSinalDeLeitura, __REVISAO_PAINEL__: '',
    nativo: { vigiaLigado: () => true, versao: () => '1' },
    ler: (k: string, p: unknown) => guardado.has(k) ? structuredClone(guardado.get(k)) : p,
    gravar: (k: string, v: unknown) => guardado.set(k, structuredClone(v)),
    agoraISO: () => new Date().toISOString(), mudarStatus: (t: string) => status.push(t), sessaoCaiu: vi.fn(), gravarEventos: vi.fn(),
    sessaoDe: async () => ({ id: 's', situacao: 'vigia' }), marcarLeitura: async () => ({ data: { id: 's' } }),
    lerNoPortal: async (codigo: string) => { pedidos.push(codigo); return responder(codigo) },
  }) as () => Promise<void>
  return { lerCompras, guardado, registros, status, pedidos, st }
}
const ok = (codigo: string) => codigo.includes('/chat/') ? [{ url: 'x', ok: true, status: 200, corpo: '[]' }] : [{ ok: false, status: 503 }]

describe('limite de consultas do Compras.gov.br (HTTP 429)', () => {
  it('para a rodada no primeiro 429, não insiste na pausa e volta devagar', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T22:00:00Z') })
    try {
      let limitado = true
      const x = montar((c) => limitado && c.includes('/chat/') ? [{ ok: false, status: 429 }] : ok(c))
      await x.lerCompras()
      // Uma leitura do quadro e um único endereço do chat: nem o segundo endereço, nem as outras compras.
      expect(x.pedidos).toHaveLength(2)
      expect(x.registros).toEqual([expect.objectContaining({ nivel: 'lento', texto: expect.stringContaining('Pausa de 5 min') })])
      expect(x.guardado.get('estado:o').compras[C[0]].falhas).toBeUndefined()
      expect(x.status.at(-1)).toContain('limitou as consultas')

      vi.advanceTimersByTime(4 * MIN)
      await x.lerCompras()
      expect(x.pedidos).toHaveLength(2)

      limitado = false
      vi.advanceTimersByTime(2 * MIN)
      await x.lerCompras()
      expect(x.pedidos.filter((c) => c.includes('/chat/'))).toHaveLength(2)
      expect(x.status.at(-1)).toContain('Leitura confirmada')
      expect(x.st.leituraFalhou).toBe(false)
      expect(x.guardado.get('estado:o').pausa.seguidas).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it('429 no quadro informativo também pausa, e o chat vem primeiro na volta', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T22:00:00Z') })
    try {
      const x = montar((c) => c.includes('/quadro-informativo/') ? [{ ok: false, status: 429 }] : ok(c))
      await x.lerCompras()
      expect(x.pedidos).toHaveLength(1)
      vi.advanceTimersByTime(6 * MIN)
      await x.lerCompras()
      expect(x.pedidos[1]).toContain('/chat/' + C[0])
    } finally { vi.useRealTimers() }
  })

  it('aumenta a pausa até 30 minutos e respeita o tempo pedido pelo portal', () => {
    const r = [{ status: 429 }]
    let p: any = null
    expect([1, 2, 3, 4, 5].map(() => { p = L.novaPausa(p, r, 0); return p.ate / MIN })).toEqual([5, 10, 20, 30, 30])
    expect(L.novaPausa(null, [{ status: 429, esperar: 900 }], 0).ate).toBe(15 * MIN)
    expect(L.novaPausa(null, [{ status: 429, esperar: 99999 }], 0).ate).toBe(60 * MIN)
    expect(L.emPausa({ ate: 5 * MIN }, 5 * MIN)).toBe(false)
    expect(L.emPausa({ ate: 500 * MIN }, 0)).toBe(false)
    expect([L.porCiclo(null, 0), L.porCiclo({ ate: 1 }, 2), L.porCiclo({ ate: 1 }, 61 * MIN)]).toEqual([3, 1, 3])
    expect(L.portalLimitou(null)).toBe(false)
  })
})
