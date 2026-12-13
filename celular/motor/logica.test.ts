import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import sha1 from './sha1.js'
import { alvosDe, codigoChat, codigoItens, codigoQuadro, devidosDe, lerChat, lerItens, lerQuadro, limparEstado, modelosChat, ORIGEM } from './logica.js'

const C1 = '15841905900122026', C2 = '09002005001592026'

describe('sha1 do celular', () => {
  it('dá o mesmo resultado do node:crypto (impressões iguais às do computador)', () => {
    for (const t of ['', 'abc', 'msg|3|Convoco a empresa ÁÉÍÕÇ 😀|2026-12-12T10:00:00.000Z', 'x'.repeat(1000)]) {
      expect(sha1.createHash('sha1').update(t).digest('hex')).toBe(createHash('sha1').update(t).digest('hex'))
    }
  })
})

describe('vigia do celular', () => {
  it('junta processos monitorados e sessões, sem as pausadas', () => {
    const canais = { p1: { compra: C1 }, p2: { compra: C2 }, p3: { compra: null } }
    const sessoes = [
      { portal: 'comprasgov', chave: C1, situacao: 'vigia', titulo: 'UASG 158419', itens_monitorados: [3, 1, 3] },
      { portal: 'comprasgov', chave: C2, situacao: 'pausada' },
      { portal: 'bll', chave: 'x', situacao: 'vigia' },
    ]
    expect(alvosDe(canais, sessoes)).toEqual([{ chave: C1, titulo: 'UASG 158419', itens: [1, 3] }])
  })
  it('lê primeiro as compras mais atrasadas e espaça as que falham', () => {
    const agora = new Date('2026-12-12T12:00:00Z')
    const alvos = [{ chave: C1, itens: [] }, { chave: C2, itens: [] }]
    const estado = { [C1]: { lidoEm: agora.getTime() - 60_000 }, [C2]: { lidoEm: agora.getTime() - 10 * 60_000 } }
    expect(devidosDe(alvos, estado, agora).map((a) => a.chave)).toEqual([C2])
    expect(devidosDe(alvos, { [C2]: { lidoEm: agora.getTime() - 10 * 60_000, falhas: 3 } }, agora).map((a) => a.chave)).toEqual([C1])
  })
  it('monta o código do portal só com endereços do Compras.gov.br', () => {
    const [m] = modelosChat(null)
    expect(codigoChat(m, { chave: C1, itens: [] })).toContain(`${ORIGEM}/comprasnet-mensagem/`)
    expect(codigoQuadro({ chave: C1 })).toContain('/quadro-informativo/esclarecimentos')
    expect(codigoItens({ chave: C1, itens: [] })).toBeNull()
    expect(codigoItens({ chave: C1, itens: [2] })).toContain('/itens/2/propostas')
    expect(modelosChat('{origem}/comprasnet-mensagem/api/v2/chat/{chave}')[0]).toBe('{origem}/comprasnet-mensagem/api/v2/chat/{chave}')
  })
  it('transforma o chat em eventos novos e não repete os já vistos', () => {
    const agora = new Date('2026-12-12T12:00:00Z')
    const corpo = JSON.stringify([{ mensagem: 'Convoco a empresa a enviar a proposta em 2 horas.', dataHora: '2026-12-12T08:55:00', remetente: 'Pregoeiro' }])
    const url = `${ORIGEM}/comprasnet-mensagem/api/v2/chat/${C1}`
    const r1 = lerChat([{ url, ok: true, status: 200, corpo }], undefined, { agora })
    expect(r1.novos).toHaveLength(1)
    expect(r1.novos[0].tipo).toBe('convocacao')
    const r2 = lerChat([{ url, ok: true, status: 200, corpo }], { vistos: r1.vistos }, { agora })
    expect(r2.novos).toHaveLength(0)
    expect(lerChat([{ url, ok: false, status: 500, corpo: '' }], undefined, { agora })).toBeNull()
  })
  it('quadro só conta quando as três listas responderam', () => {
    const base = `${ORIGEM}/comprasnet-fase-externa/api/v1/compras/${C1}/quadro-informativo/`
    const ok = (c, lista) => ({ url: base + c, ok: true, status: 200, corpo: JSON.stringify({ informativos: lista }) })
    const respostas = [ok('avisos', [{ mensagem: 'Edital republicado.', dataHoraInclusao: '2026-12-10T10:00:00' }]), ok('esclarecimentos', []), ok('impugnacoes', [])]
    const r = lerQuadro(respostas, undefined)
    expect(r.eventos).toHaveLength(1)
    expect(r.eventos[0].dados.historico).toBe(true)
    expect(lerQuadro(respostas.slice(0, 2).concat({ url: base + 'impugnacoes', ok: false, status: 503 }), undefined)).toBeNull()
  })
  it('itens: primeira leitura só guarda a referência', () => {
    const url = `${ORIGEM}/comprasnet-fase-externa/api/v1/compras/${C1}/itens/1/propostas`
    const corpo = JSON.stringify({ descricao: 'Papel', propostasItem: [{ participante: { identificacao: '12345678000190', nome: 'A' }, classificacao: 1, situacao: 3 }] })
    const r = lerItens([{ url, ok: true, status: 200, corpo }], undefined, { empresas: [{ cnpj: '12345678000190' }], chave: C1 })
    expect(r.eventos).toHaveLength(0)
    expect(Object.keys(r.itens)).toEqual(['1'])
  })
  it('esquece compras sem leitura há 90 dias', () => {
    const agora = new Date('2026-12-12T12:00:00Z')
    expect(Object.keys(limparEstado({ a: { lidoEm: agora.getTime() }, b: { lidoEm: 0 } }, agora))).toEqual(['a'])
  })
})

describe('Configurar o celular (ajustes do Android)', () => {
  it('app antigo, sem a ponte de permissões: sem lista', async () => {
    const { itensAjustes } = await import('./logica.js')
    expect(itensAjustes(null, false)).toBeNull()
  })
  it('lista o que falta e marca o que já foi liberado', async () => {
    const { itensAjustes } = await import('./logica.js')
    const itens = itensAjustes({ notificacoes: true, bateria: false, sobrepor: false, inicio: false }, false)
    expect(itens.map((i) => [i.id, i.feito])).toEqual([['notificacoes', true], ['bateria', false], ['sobrepor', false]])
  })
  it('início automático só aparece nas marcas que têm a tela, e fica feito quando o cliente confirma', async () => {
    const { itensAjustes } = await import('./logica.js')
    const p = { notificacoes: true, bateria: true, sobrepor: true, inicio: true }
    expect(itensAjustes(p, false).find((i) => i.id === 'inicio')).toMatchObject({ feito: false, confirmar: true })
    expect(itensAjustes(p, true).every((i) => i.feito)).toBe(true)
  })
})
