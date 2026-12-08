import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import maq from './maquina.cjs'
import estr from './estrategias.cjs'
import cg from './conectores/comprasgov.cjs'

const CHAVE = '15841905900122026'
const API = 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-disputa/api'

function montar({ simulacao = true, resposta = { ok: true, status: 201, mensagem: '' } as { ok: boolean; status: number; mensagem: string } } = {}) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'pav-'))
  const estrategias = estr.criarEstrategias(pasta)
  estrategias.definirSimulacao(simulacao)
  const registros: Record<string, unknown>[] = []
  const logs: Record<string, unknown>[] = []
  const avisos: string[] = []
  let relogio = 1_000_000
  const executar = vi.fn(async () => resposta)
  const m = maq.criarMaquina({
    estrategias, executar, registrar: (r: Record<string, unknown>) => registros.push(r), notificar: (t: string) => avisos.push(t),
    validarSessao: async () => true, tituloDe: () => 'Pregão 90012/2026', agora: () => relogio, log: (r: Record<string, unknown>) => logs.push(r),
  })
  const ctx = { estado: new Map(), apis: new Map(), empresas: [], agora: new Date(relogio) }
  cg.lerResposta(`${API}/v1/compras/${CHAVE}/itens/em-disputa`, [{ numero: 1, faseItem: 'AB', situacao: 'Em disputa aberta', melhorValor: 10, valorMeuLance: 12, posicao: 3 }], ctx)
  return { m, ctx, estrategias, registros, logs, avisos, executar, passar: (ms: number) => { relogio += ms; for (const it of ctx.estado.values()) it.atualizadoEm = new Date(relogio).toISOString() } }
}

describe('ciclo da máquina de lances', () => {
  it('registra a duração da resposta, a reação e o nível de lentidão por item', async () => {
    const t = montar({ simulacao: false })
    t.estrategias.mudar('comprasgov', CHAVE, '1', { ligado: true, minimo: 8, desconto: 0.5 })
    t.executar.mockImplementation(async () => { t.passar(3501); return { ok: true, status: 201, mensagem: '' } })
    await Promise.all(t.m.avaliar('comprasgov', cg, t.ctx).envios)
    expect(t.logs[0]).toMatchObject({ portal: 'comprasgov', chave: CHAVE, item: '1', tipo: 'lance_enviado', nivel: 'lento', duracaoMs: 3501, dados: { valor: 9.5, reacaoMs: 0, status: 201 } })
  })
  it('item parado não faz nada', async () => {
    const t = montar()
    const r = t.m.avaliar('comprasgov', cg, t.ctx)
    expect(r.envios).toHaveLength(0)
    expect(t.registros).toHaveLength(0)
  })

  it('em simulação mostra o lance e não chama o portal; respeita o intervalo', async () => {
    const t = montar()
    t.estrategias.mudar('comprasgov', CHAVE, '1', { ligado: true, minimo: 8, desconto: 0.5 })
    await Promise.all(t.m.avaliar('comprasgov', cg, t.ctx).envios)
    expect(t.executar).not.toHaveBeenCalled()
    expect(t.registros[0]).toMatchObject({ enviado: false, valor: 9.5 })
    expect(String(t.registros[0].texto)).toContain('Simulação')
    expect(t.m.avaliar('comprasgov', cg, t.ctx).envios).toHaveLength(0)
    t.passar(3_000)
    expect(t.m.avaliar('comprasgov', cg, t.ctx).envios).toHaveLength(0)
    cg.lerResposta(`${API}/v1/compras/${CHAVE}/itens/em-disputa`, [{ numero: 1, situacao: 'Em disputa aberta', melhorValor: 9.4, valorMeuLance: 9.5, posicao: 2 }], t.ctx)
    expect(t.m.avaliar('comprasgov', cg, t.ctx).envios).toHaveLength(1)
  })

  it('de verdade, envia pela página com o endereço e a fase vistos', async () => {
    const t = montar({ simulacao: false })
    t.estrategias.mudar('comprasgov', CHAVE, '1', { ligado: true, minimo: 8, desconto: 0.5 })
    await Promise.all(t.m.avaliar('comprasgov', cg, t.ctx).envios)
    expect(t.executar).toHaveBeenCalledTimes(1)
    const codigo = String((t.executar.mock.calls[0] as unknown[])[1])
    expect(codigo).toContain(`${API}/v1/compras/${CHAVE}/itens/1/lances`)
    expect(codigo).toContain('\\"faseItem\\":\\"AB\\"')
    expect(t.registros[0]).toMatchObject({ enviado: true, valor: 9.5 })
  })

  it('três recusas seguidas desligam o item e avisam', async () => {
    const t = montar({ simulacao: false, resposta: { ok: false, status: 422, mensagem: 'Lance inferior à variação mínima' } })
    t.estrategias.mudar('comprasgov', CHAVE, '1', { ligado: true, minimo: 8, desconto: 0.5 })
    for (let i = 0; i < 3; i++) { await Promise.all(t.m.avaliar('comprasgov', cg, t.ctx).envios); t.passar(21_000) }
    expect(t.registros.filter((r) => r.recusado)).toHaveLength(3)
    expect(String(t.registros[0].texto)).toContain('variação mínima')
    expect(t.estrategias.de('comprasgov', CHAVE, '1').ligado).toBe(false)
    expect(t.avisos).toContain('Máquina de lances parou um item')
    expect(t.m.avaliar('comprasgov', cg, t.ctx).envios).toHaveLength(0)
  })

  it('avisa uma vez quando chega ao mínimo e não envia', async () => {
    const t = montar({ simulacao: false })
    t.estrategias.mudar('comprasgov', CHAVE, '1', { ligado: true, minimo: 11, desconto: 0.5 })
    t.m.avaliar('comprasgov', cg, t.ctx); t.m.avaliar('comprasgov', cg, t.ctx)
    expect(t.executar).not.toHaveBeenCalled()
    expect(t.avisos.filter((a) => a === 'Lance mínimo alcançado')).toHaveLength(1)
  })

  it('parar tudo desliga os itens na hora', () => {
    const t = montar()
    t.estrategias.mudar('comprasgov', CHAVE, '1', { ligado: true, minimo: 8, desconto: 0.5 })
    t.estrategias.pararTudo()
    expect(t.m.avaliar('comprasgov', cg, t.ctx).envios).toHaveLength(0)
  })
})

describe('proteções contra resultado incerto',()=>{
 it('não repete um envio sem resposta mesmo que o cliente religue o item',async()=>{
  const t=montar({simulacao:false,resposta:{ok:false,status:0,mensagem:'Sem resposta'}})
  t.estrategias.mudar('comprasgov',CHAVE,'1',{ligado:true,minimo:8,desconto:.5})
  await Promise.all(t.m.avaliar('comprasgov',cg,t.ctx).envios)
  expect(t.estrategias.de('comprasgov',CHAVE,'1').ligado).toBe(false)
  t.estrategias.mudar('comprasgov',CHAVE,'1',{ligado:true});t.passar(30000)
  expect(t.m.avaliar('comprasgov',cg,t.ctx).envios).toHaveLength(0)
  expect(t.executar).toHaveBeenCalledTimes(1)
 })
 it('não envia usando uma informação antiga da sala',async()=>{
  const t=montar({simulacao:false});t.estrategias.mudar('comprasgov',CHAVE,'1',{ligado:true,minimo:8,desconto:.5})
  for(const it of t.ctx.estado.values())it.atualizadoEm=new Date(900000).toISOString()
  expect(t.m.avaliar('comprasgov',cg,t.ctx).envios).toHaveLength(0)
  expect(t.executar).not.toHaveBeenCalled()
 })
})

describe('recusa por intervalo', () => {
  it('o portal pede para aguardar: espera o tempo pedido e não conta como falha', async () => {
    const t = montar({ simulacao: false, resposta: { ok: false, status: 422, mensagem: 'Aguarde 20 segundos para enviar um novo lance' } })
    t.estrategias.mudar('comprasgov', CHAVE, '1', { ligado: true, minimo: 8, desconto: 0.5 })
    for (let i = 0; i < 4; i++) { await Promise.all(t.m.avaliar('comprasgov', cg, t.ctx).envios); t.passar(3_100) }
    expect(t.estrategias.de('comprasgov', CHAVE, '1').ligado).toBe(true) // não desligou
    expect(t.executar).toHaveBeenCalledTimes(1) // aguardando os 20 s pedidos
    t.passar(20_000)
    await Promise.all(t.m.avaliar('comprasgov', cg, t.ctx).envios)
    expect(t.executar).toHaveBeenCalledTimes(2)
  })
})
