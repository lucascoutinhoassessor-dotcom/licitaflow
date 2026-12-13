import { describe, expect, it, vi } from 'vitest'
import sinoMod from './sino.cjs'

const ORG = '11111111-1111-1111-1111-111111111111'
const USER = '22222222-2222-2222-2222-222222222222'
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`

type Linha = { id: string; org_id: string; user_id: string; tipo: string; titulo: string; mensagem: string; link: string | null; created_at: string; lida_em: string | null }

/** Supabase de mentira: filtra as linhas como o PostgREST e registra as chamadas de leitura. */
function falso(linhas: Linha[]) {
  const rpc = vi.fn(async (nome: string, args: { p_org: string; p_itens: { tipo: string; id: string }[]; p_todas: boolean }) => {
    if (nome !== 'central_notificacoes_ler') throw new Error('rpc inesperada')
    for (const it of args.p_itens) {
      const l = linhas.find((x) => x.id === it.id && it.tipo === 'mensagem' && x.org_id === args.p_org)
      if (l && !l.lida_em) l.lida_em = new Date().toISOString()
    }
    return { error: null }
  })
  const filtros: string[][] = []
  function from(tabela: string) {
    expect(tabela).toBe('notificacoes')
    const f: ((l: Linha) => boolean)[] = []
    const usados: string[] = []
    let head = false, ordem = false, limite = Infinity
    const q = {
      select: (_c: string, o?: { head?: boolean }) => { head = !!o?.head; return q },
      eq: (c: keyof Linha, v: string) => { usados.push(`${c}=${v}`); f.push((l) => l[c] === v); return q },
      is: (c: keyof Linha, v: null) => { usados.push(`${c} is null`); f.push((l) => l[c] === v); return q },
      order: () => { ordem = true; return q },
      limit: (n: number) => { limite = n; return q },
      then: (ok: (r: unknown) => void) => {
        filtros.push(usados)
        let r = linhas.filter((l) => f.every((g) => g(l)))
        if (ordem) r = [...r].sort((a, b) => b.created_at.localeCompare(a.created_at))
        r = r.slice(0, limite)
        ok(head ? { count: r.length, error: null } : { data: r, error: null })
      },
    }
    return q
  }
  return { sb: { from, rpc }, rpc, filtros }
}

const linha = (n: number, extra: Partial<Linha> = {}): Linha => ({
  id: id(n), org_id: ORG, user_id: USER, tipo: 'sentinela', titulo: `Aviso ${n}`, mensagem: `Texto ${n}`,
  link: '/app/agentes/sentinela', created_at: `2026-12-12T10:${String(n).padStart(2, '0')}:00Z`, lida_em: null, ...extra,
})

describe('sino do app', () => {
  it('lista só os avisos do vigia do próprio usuário, os mais novos primeiro, com o número de não lidos', async () => {
    const { sb, filtros } = falso([
      linha(1), linha(2, { lida_em: '2026-12-12T11:00:00Z' }), linha(3),
      linha(4, { tipo: 'ia' }), linha(5, { user_id: 'outro' }), linha(6, { org_id: 'outra' }),
    ])
    const aoMudar = vi.fn()
    const s = sinoMod.criarSino({ sb, conta: () => ({ orgId: ORG, userId: USER }), aoMudar })
    await s.atualizar()
    expect(s.estado.naoLidas).toBe(2)
    expect(s.estado.itens.map((x: { id: string }) => x.id)).toEqual([id(3), id(2), id(1)])
    expect(s.estado.itens[1].lida).toBe(true)
    expect(s.estado.itens[0]).toMatchObject({ titulo: 'Aviso 3', texto: 'Texto 3', link: '/app/agentes/sentinela', lida: false })
    for (const usados of filtros) expect(usados).toEqual(expect.arrayContaining([`org_id=${ORG}`, `user_id=${USER}`, 'tipo=sentinela']))
    expect(aoMudar).toHaveBeenCalledTimes(1)
    await s.atualizar() // nada mudou: a tela não é redesenhada
    expect(aoMudar).toHaveBeenCalledTimes(1)
  })

  it('marca como lido pela mesma função do site e o que o site leu aparece lido aqui', async () => {
    const linhas = [linha(1), linha(2), linha(3)]
    const { sb, rpc } = falso(linhas)
    const s = sinoMod.criarSino({ sb, conta: () => ({ orgId: ORG, userId: USER }) })
    await s.atualizar()
    await s.marcar([id(2)])
    expect(rpc).toHaveBeenCalledWith('central_notificacoes_ler', { p_org: ORG, p_itens: [{ tipo: 'mensagem', id: id(2) }], p_todas: false })
    expect(s.estado.naoLidas).toBe(2)
    // Lido no site (outra sessão): a próxima leitura do app mostra lido.
    linhas[0].lida_em = '2026-12-12T12:00:00Z'
    await s.atualizar()
    expect(s.estado.naoLidas).toBe(1)
    expect(s.estado.itens.find((x: { id: string }) => x.id === id(1)).lida).toBe(true)
  })

  it('"marcar todas" lê só os avisos do vigia, nunca marca a central inteira', async () => {
    const linhas = [linha(1), linha(2), linha(3, { tipo: 'radar' })]
    const { sb, rpc } = falso(linhas)
    const s = sinoMod.criarSino({ sb, conta: () => ({ orgId: ORG, userId: USER }) })
    await s.marcar([], true)
    expect(rpc).toHaveBeenCalledTimes(1)
    const args = rpc.mock.calls[0][1]
    expect(args.p_todas).toBe(false)
    expect(args.p_itens.map((x: { id: string }) => x.id).sort()).toEqual([id(1), id(2)])
    expect(linhas[2].lida_em).toBeNull()
    expect(s.estado.naoLidas).toBe(0)
  })

  it('ignora ids estranhos, links fora do aplicativo e limpa ao sair da conta', async () => {
    const { sb, rpc } = falso([linha(1, { link: 'https://golpe.example/app' }), linha(2, { link: '/app/processos?id=1' })])
    let conta: { orgId: string; userId: string } | null = { orgId: ORG, userId: USER }
    const s = sinoMod.criarSino({ sb, conta: () => conta })
    await s.atualizar()
    expect(s.estado.itens.map((x: { link: string | null }) => x.link)).toEqual(['/app/processos?id=1', null])
    await s.marcar(['nao-e-id', 42 as unknown as string])
    expect(rpc).not.toHaveBeenCalled()
    conta = null
    await s.atualizar()
    expect(s.estado).toMatchObject({ naoLidas: 0, itens: [] })
    await expect(s.marcar([id(1)])).rejects.toThrow(/Entre/)
  })

  it('falha de rede vira aviso na tela sem lançar erro e mantém a lista anterior', async () => {
    const { sb } = falso([linha(1)])
    let quebrar = false
    const sbQuebra = { ...sb, from: (t: string) => { if (quebrar) throw new Error('fetch failed'); return sb.from(t) } }
    const s = sinoMod.criarSino({ sb: sbQuebra, conta: () => ({ orgId: ORG, userId: USER }) })
    await s.atualizar()
    quebrar = true
    await expect(s.atualizar()).resolves.toBeTruthy()
    expect(s.estado.erro).toMatch(/Não foi possível/)
    expect(s.estado.itens).toHaveLength(1)
  })
})

describe('destino das notificações', () => {
  it('aceita só rotas /app do site', () => {
    expect(sinoMod.destinoNotificacao('/app/agentes/sentinela')).toBe('/app/agentes/sentinela')
    expect(sinoMod.destinoNotificacao('/app?x=1#a')).toBe('/app?x=1#a')
    for (const ruim of [null, '', '/master', '//golpe.example/app', '/app\\..', '/app/ x', 'javascript:alert(1)', '/application']) {
      expect(sinoMod.destinoNotificacao(ruim)).toBeNull()
    }
  })
})
