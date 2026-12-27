import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { criarAprendiz, reconhecer, montarCorpo, montarEnvio, lerFormato, escrever, semSegredos, interpretar } = require('./aprendizLance.cjs')
const { bll } = require('./conectores/generico.cjs')
const { criarMaquina } = require('./maquina.cjs')
const { criarEstrategias } = require('./estrategias.cjs')
const { monitorar } = require('./monitor.cjs')
const { criarVigiaConexao } = require('./vigiaConexao.cjs')

const URL_LANCE = 'https://bllcompras.com/Room/EnviarLance'
const pedido = (valor: unknown, extra = {}) => ({ id: 'r1', url: URL_LANCE, metodo: 'POST', cabecalhos: { 'Content-Type': 'application/json', Cookie: 'x=1', 'X-CSRF-Token': 'abc' }, corpo: JSON.stringify({ idLote: 88123, valorLance: valor, ...extra }) })
const novoCtx = () => ({ estado: new Map(), apis: new Map(), empresas: [], aprendiz: criarAprendiz(), chavesPagina: new Map(), chavesVistas: new Map() }) as Record<string, any>
const sala = (ctx: unknown, itens: unknown[]) => bll.lerResposta('https://bllcompras.com/Room/Itens?param1=SALA9', JSON.stringify({ itens }), ctx)
const item = (n: number, melhorLance: number, meuLance?: number) => ({ numeroItem: n, situacao: 'Em disputa', melhorLance, ...(meuLance ? { meuLance } : {}) })

function ensinar(ctx: ReturnType<typeof novoCtx>, resposta = '{"sucesso":true}') {
  sala(ctx, [item(1, 12, 13), item(2, 50, 60)])
  ctx.aprendiz.observar(pedido('11,50'), { chave: 'SALA9', janela: 7, estado: ctx.estado })
  ctx.aprendiz.respondeu(7, 'r1', 200, resposta)
  expect(ctx.aprendiz.conferir(ctx.estado)).toEqual([]) // a sala ainda não mostrou
  sala(ctx, [item(1, 11.5, 11.5), item(2, 50, 60)])
  return ctx.aprendiz.conferir(ctx.estado)
}

describe('reconhecer o envio do lance', () => {
  it('guarda e repete o formato do valor', () => {
    for (const [de, para] of [['10,50', '9,30'], ['R$ 1.234,50', 'R$ 9,30'], ['10.50', '9.30'], [10.5, 9.3], ['10', '9.3']]) expect(escrever(lerFormato(de), 9.3)).toBe(para)
    expect(escrever(lerFormato('1.234,50'), 1200)).toBe('1.200,00')
    expect(escrever(lerFormato('10,5000'), 9.1234)).toBe('9,1234')
    expect(escrever(lerFormato('10,50'), 9.1234)).toBe('9,1234')
    expect(lerFormato('1.234')).toBeNull() // ambíguo
  })
  it('troca só o valor, em JSON e em formulário', () => {
    expect(JSON.parse(montarCorpo(reconhecer(pedido('11,50')), 9))).toEqual({ idLote: 88123, valorLance: '9,00' })
    const f = reconhecer({ ...pedido(0), cabecalhos: {}, corpo: 'idLote=5&Valor=1.234%2C50&obs=' })
    expect(montarCorpo(f, 1000)).toBe('idLote=5&Valor=1.000%2C00&obs=')
  })
  it('na dúvida não aprende', () => {
    expect(reconhecer(pedido('10,00', { valorTotal: '100,00' }))).toBeNull()
    expect(reconhecer(pedido('abc'))).toBeNull()
    expect(reconhecer({ ...pedido('10,00'), url: 'https://bllcompras.com/Chat/Enviar' })).toBeNull()
    expect(reconhecer({ ...pedido('10,00'), url: 'https://bllcompras.com/Lance/Cancelar' })).toBeNull()
    expect(reconhecer({ ...pedido('10,00'), metodo: 'GET' })).toBeNull()
  })
  it('BLL/BNC: valor no endereço, sem corpo; com código de captcha nunca repete', () => {
    const u = 'https://bllcompras.com/Batch/SendBid?param1=%5Bgkz%5Da%2Fb%3D&param2=11%2C50'
    const m = reconhecer({ url: u, metodo: 'POST', corpo: undefined })
    expect(m.valor).toBe(11.5)
    const envio = new URL(montarEnvio(m, 9.3).url)
    expect([...envio.searchParams]).toEqual([['param1', '[gkz]a/b='], ['param2', '9,30']])
    expect(reconhecer({ url: u + '&token=03AF', metodo: 'POST' })).toBeNull()
    expect(reconhecer({ ...pedido('10,00'), corpo: 'valorLance=10%2C00&g-recaptcha-response=x', cabecalhos: {} })).toBeNull()
  })
  it('não guarda cookie e esconde os segredos na amostra', () => {
    const m = reconhecer(pedido('10,00', { __RequestVerificationToken: 'segredo' }))
    expect(m.cabecalhos).not.toHaveProperty('Cookie')
    expect(semSegredos(m)).not.toContain('segredo')
  })
})

describe('confirmar na sala', () => {
  it('aprende só o item que passou a mostrar o lance', () => {
    const ctx = novoCtx()
    expect(ensinar(ctx)).toEqual([{ chave: 'SALA9', item: '1', valor: 11.5 }])
    expect(bll.faltaParaLance(ctx, 'SALA9', '1')).toBeNull()
    expect(bll.faltaParaLance(ctx, 'SALA9', '2')).toMatch(/primeiro lance/)
  })
  it('dois itens com o mesmo valor, resposta recusada ou prazo vencido: não aprende', () => {
    const ctx = novoCtx()
    sala(ctx, [item(1, 12), item(2, 50)])
    ctx.aprendiz.observar(pedido('11,50'), { chave: 'SALA9', janela: 7, estado: ctx.estado })
    ctx.aprendiz.respondeu(7, 'r1', 200, '{}')
    sala(ctx, [item(1, 11.5), item(2, 11.5)])
    expect(ctx.aprendiz.conferir(ctx.estado)).toEqual([])

    const c2 = novoCtx()
    sala(c2, [item(1, 12)])
    c2.aprendiz.observar(pedido('11,50'), { chave: 'SALA9', janela: 7, estado: c2.estado })
    c2.aprendiz.respondeu(7, 'r1', 400, '{}')
    sala(c2, [item(1, 11.5)])
    expect(c2.aprendiz.conferir(c2.estado)).toEqual([])

    let t = 0
    const c3 = { ...novoCtx(), aprendiz: criarAprendiz({ agora: () => t }) }
    sala(c3, [item(1, 12)])
    c3.aprendiz.observar(pedido('11,50'), { chave: 'SALA9', janela: 7, estado: c3.estado })
    c3.aprendiz.respondeu(7, 'r1', 200, '{}')
    t = 60_000
    expect(c3.aprendiz.conferir(c3.estado)).toEqual([])
    expect(bll.faltaParaLance(c3, 'SALA9', '1')).toMatch(/não confirmou/)
  })
  it('sala com captcha em cada lance: explica em vez de tentar', () => {
    const ctx = novoCtx(); sala(ctx, [item(1, 12)])
    ctx.aprendiz.observar({ id: 'z', url: 'https://bllcompras.com/Batch/SendBid?param1=a&param2=11%2C50&token=03A', metodo: 'POST' }, { chave: 'SALA9', janela: 7, estado: ctx.estado })
    expect(bll.faltaParaLance(ctx, 'SALA9', '1')).toMatch(/captcha/)
  })
  it('token renovado pela página entra no próximo envio; janela fechada apaga o aprendido', () => {
    const ctx = novoCtx(); ensinar(ctx)
    ctx.aprendiz.observar({ id: 'x', url: 'https://bllcompras.com/Room/Itens', metodo: 'GET', cabecalhos: { 'x-csrf-token': 'novo' } }, { chave: 'SALA9', janela: 7, estado: ctx.estado })
    expect(ctx.aprendiz.codigo('SALA9', '1', 9)).toContain('"X-CSRF-Token":"novo"')
    ctx.aprendiz.esquecer(7)
    expect(ctx.aprendiz.modelo('SALA9', '1')).toBeNull()
  })
})

describe('resposta do lance automático', () => {
  const m = { resposta: '{"sucesso":true,"mensagem":"Lance registrado"}' }
  const r = (corpo: string, extra = {}) => interpretar({ ok: true, status: 200, corpo, ...extra }, m)
  it('BLL/BNC: erro que vem com status 200 é recusa, com a mensagem do portal', () => {
    const b = { resposta: '{"modal":"","html":"<b>lista</b>"}' }
    const x = (modal: string, html: string) => interpretar({ ok: true, status: 200, corpo: JSON.stringify({ modal, html }) }, b)
    expect(x('', '<b>lista nova</b>').ok).toBe(true)
    expect(x('error', '<p>Lance deve ser menor</p>')).toMatchObject({ ok: false, status: 422, mensagem: 'Lance deve ser menor' })
    expect(x('info', 'x')).toMatchObject({ ok: false, status: 0 })
  })
  it('só aceita resposta igual à do lance manual', () => {
    expect(r('{"sucesso":true,"mensagem":"Lance registrado"}').ok).toBe(true)
    expect(r('{"sucesso":false,"mensagem":"Lance inválido"}')).toMatchObject({ ok: false, status: 422 })
    expect(r('{"sucesso":false,"mensagem":"xyz"}')).toMatchObject({ ok: false, status: 0 })
    expect(r('<html>outra coisa</html>')).toMatchObject({ ok: false, status: 0 })
    expect(r('', { login: true })).toMatchObject({ ok: false, status: 401 })
  })
})

describe('do lance manual ao automático', () => {
  function maquina(ctx: unknown, resposta: string, simulacao = false) {
    const estrategias = criarEstrategias(fs.mkdtempSync(path.join(os.tmpdir(), 'pav-')))
    estrategias.definirSimulacao(simulacao)
    const enviados: { url: string; body: string }[] = [], registros: Record<string, unknown>[] = []
    const executar = vi.fn((_p: string, codigo: string) => runInNewContext(codigo, { fetch: async (url: string, o: { body: string }) => { enviados.push({ url, body: o.body }); return { ok: true, status: 200, redirected: false, url, text: async () => resposta } } }))
    const m = criarMaquina({ estrategias, executar, registrar: (r: Record<string, unknown>) => registros.push(r), notificar: () => {}, validarSessao: async () => true, tituloDe: () => 'x' })
    return { estrategias, enviados, registros, executar, rodar: () => Promise.all(m.avaliar('bll', bll, ctx).envios), decisao: (i: string) => m.decisaoDe(`bll:SALA9:${i}`) }
  }
  it('sem o lance manual não envia nada; com ele, cobre o concorrente até o mínimo', async () => {
    const ctx = novoCtx(); ensinar(ctx)
    const t = maquina(ctx, '{"sucesso":true}')
    for (const i of ['1', '2']) t.estrategias.mudar('bll', 'SALA9', i, { ligado: true, minimo: 9, desconto: 0.1 })
    sala(ctx, [item(1, 11, 11.5), item(2, 49, 60)])
    await t.rodar()
    expect(t.enviados).toEqual([{ url: URL_LANCE, body: '{"idLote":88123,"valorLance":"10,90"}' }])
    expect(t.decisao('2')).toMatchObject({ acao: 'esperar', motivo: expect.stringMatching(/primeiro lance/) })
    expect(t.registros[0]).toMatchObject({ portal: 'bll', enviado: true, valor: 10.9 })
    // O envio da máquina, visto pelo monitor, não conta como lance manual.
    expect(ctx.aprendiz.observar(pedido('10,90'), { chave: 'SALA9', janela: 7, estado: ctx.estado })).toBeNull()
  })
  it('resposta estranha: desliga o item e não reenvia', async () => {
    const ctx = novoCtx(); ensinar(ctx)
    const t = maquina(ctx, '<html>manutenção</html>')
    t.estrategias.mudar('bll', 'SALA9', '1', { ligado: true, minimo: 9, desconto: 0.1 })
    sala(ctx, [item(1, 11, 11.5)])
    await t.rodar(); await t.rodar()
    expect(t.enviados).toHaveLength(1)
    expect(t.estrategias.de('bll', 'SALA9', '1').ligado).toBe(false)
  })
  it('em simulação não envia, nem precisa do lance manual', async () => {
    const ctx = novoCtx(); sala(ctx, [item(1, 11, 11.5)])
    const t = maquina(ctx, '{}', true)
    t.estrategias.mudar('bll', 'SALA9', '1', { ligado: true, minimo: 9, desconto: 0.1 })
    await t.rodar()
    expect(t.executar).not.toHaveBeenCalled()
    expect(t.registros[0]).toMatchObject({ enviado: false, valor: 10.9 })
  })
})

describe('estabilidade nos outros portais', () => {
  it('o monitor entrega o envio e a resposta, e nunca o formulário de página inteira', async () => {
    let ouvir: (...a: unknown[]) => Promise<void> = async () => {}
    const dbg = { attach: () => {}, detach: () => {}, sendCommand: vi.fn(async (c: string) => (c === 'Network.getResponseBody' ? { body: '{"sucesso":true}' } : {})), on: (n: string, f: typeof ouvir) => { if (n === 'message') ouvir = f } }
    const aoEnvio = vi.fn(() => true), aoRespostaEnvio = vi.fn()
    monitorar({ debugger: dbg, id: 1 }, bll, { contexto: novoCtx, aoEnvio, aoRespostaEnvio })
    const req = (type: string) => ({ requestId: 'a', type, request: { url: URL_LANCE, method: 'POST', headers: {}, postData: '{}' } })
    await ouvir(null, 'Network.requestWillBeSent', req('Document'))
    expect(aoEnvio).not.toHaveBeenCalled()
    await ouvir(null, 'Network.requestWillBeSent', req('XHR'))
    await ouvir(null, 'Network.responseReceived', { requestId: 'a', type: 'XHR', response: { url: URL_LANCE, status: 200 } })
    await ouvir(null, 'Network.loadingFinished', { requestId: 'a', encodedDataLength: 10 })
    expect(aoRespostaEnvio).toHaveBeenCalledWith('a', 200, '{"sucesso":true}')
  })
  it('duas salas abertas não misturam itens, e o endereço da página manda no processo', () => {
    const ctx = novoCtx()
    ctx.chavesPagina.set(1, 'SALA1'); ctx.chavesPagina.set(2, 'SALA2')
    const ws = (v: number) => JSON.stringify({ itens: [item(1, v)] })
    ctx.janela = 1; expect(bll.lerQuadroWs(ws(10), ctx).chave).toBe('SALA1')
    ctx.janela = 2; expect(bll.lerQuadroWs(ws(20), ctx).chave).toBe('SALA2')
    ctx.janela = 1; expect(bll.lerResposta('https://bllcompras.com/Room/Lance?id=99999', ws(9), ctx).chave).toBe('SALA1')
    expect(bll.itensDe(ctx, 'SALA2')[0].melhor).toBe(20)
    ctx.janela = 3; expect(bll.lerQuadroWs(ws(5), ctx).chave).toBeNull()
  })
  it('sala quieta não recarrega; sair da sala também não; queda de verdade sim', () => {
    const on = { online: true, logado: true }
    const v = criarVigiaConexao({ relogio: false })
    v.socketAberto('a', 0)
    expect(v.avaliar(900_000, on)).toMatchObject({ estado: 'ok', recarregar: false })
    v.navegou(); v.socketFechado('a', 900_000)
    expect(v.avaliar(1_000_000, on).recarregar).toBe(false)
    v.socketAberto('b', 1_000_000); v.socketFechado('b', 1_010_000)
    expect(v.avaliar(1_045_000, on).recarregar).toBe(true)
    v.recarregou(1_045_000); v.navegou(); v.respostaOk(1_050_000)
    expect(v.avaliar(1_200_000, on)).toMatchObject({ estado: 'ok', recarregar: false })
  })
})
