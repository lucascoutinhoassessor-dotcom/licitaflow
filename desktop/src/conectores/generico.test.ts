import { describe, expect, it } from 'vitest'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { bll, bnc, licitanet, pcp, limparChave } = require('./generico.cjs')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { classificacao } = require('../classificacao.cjs')

const ctx = () => ({ estado: new Map(), apis: new Map(), empresas: [{ razao_social: 'Papelaria Exemplo Ltda', cnpj: '12345678000199' }] as unknown[] })

describe('conectores dos outros portais', () => {
  it('cada portal só reconhece o próprio domínio', () => {
    expect(bll.interessa('https://bllcompras.com/Process/Room?param1=abc')).toBe(true)
    expect(bll.interessa('https://bnccompras.com/x')).toBe(false)
    expect(bnc.interessa('https://bnccompras.com/api/sala/1')).toBe(true)
    expect(pcp.interessa('https://operacao.portaldecompraspublicas.com.br/18/sala/123')).toBe(true)
    expect(licitanet.interessa('https://licitanet.com.br/app.js')).toBe(false) // arquivo estático
    expect(bll.entradas.producao).toMatch(/^https:\/\/bllcompras\.com\//)
    expect(pcp.lances).toBe(false)
  })

  it('tira o id do processo do endereço no formato aceito pelo LicitaForce', () => {
    expect(bll.chaveDaUrl('https://bllcompras.com/Process/ProcessView?param1=%5Bgkz%5DAbC+12%3D%3D')).toBe('gkz-AbC-12')
    expect(pcp.chaveDaUrl('https://operacao.portaldecompraspublicas.com.br/18/sala/987654/lances')).toBe('987654')
    expect(bnc.chaveDaUrl('https://bllcompras.com/x?id=123')).toBeNull()
    expect(limparChave('a'.repeat(80))).toHaveLength(60)
  })

  it('percebe o login sem ler o token', () => {
    expect(bll.indicaLogin('https://bllcompras.com/api/x', { Authorization: 'Bearer y' })).toBe(true)
    expect(bll.indicaLogin('https://bllcompras.com/Process/ProcessSearch', {})).toBe(true)
    expect(bll.indicaLogin('https://bllcompras.com/Home/Login', {})).toBe(false)
  })

  it('lê itens só em endereços da sala, e lembra o processo aberto', () => {
    const c = ctx()
    // Lista de processos (fora da sala) não vira item.
    expect(bll.lerResposta('https://bllcompras.com/Process/List?param1=X1', JSON.stringify([{ numero: 1, situacao: 'Aberta', melhorValor: 5 }]), c).eventos).toHaveLength(0)
    const r = bll.lerResposta('https://bllcompras.com/Room/Itens?param1=SALA9', JSON.stringify({ itens: [{ numeroItem: 1, situacao: 'Em disputa', melhorLance: '10,50', posicao: 2 }] }), c)
    expect(r.chave).toBe('SALA9')
    expect(r.eventos.map((e: { tipo: string }) => e.tipo)).toEqual(['fase', 'lance', 'posicao'])
    expect(bll.itensDe(c, 'SALA9')[0]).toMatchObject({ item: '1', melhor: 10.5 })
    expect(classificacao(c, 'SALA9', '1').linhas[0]).toMatchObject({ valor: 10.5, origem: 'Concorrente' })
  })

  it('lê o chat pelo WebSocket (SignalR e Socket.IO)', () => {
    const c = ctx()
    bnc.lerResposta('https://bnccompras.com/Room/Index?param1=P77', '<html></html>', c)
    const signalr = JSON.stringify({ type: 1, target: 'ReceberMensagem', arguments: [{ remetente: 'Pregoeiro', mensagem: 'Papelaria Exemplo Ltda, envie a proposta ajustada em até 2 horas.', dataHora: '2026-12-01T10:00:00' }] }) + '\u001e'
    const r = bnc.lerQuadroWs(signalr, c)
    expect(r.chave).toBe('P77')
    expect(r.eventos[0]).toMatchObject({ tipo: 'convocacao', autor: 'Pregoeiro', cita_cliente: true })
    expect(r.eventos[0].prazo).toBeTruthy()
    const io = '42' + JSON.stringify(['chat', { autor: 'Pregoeiro', texto: 'Sessão suspensa até amanhã às 9h.' }])
    expect(pcp.lerQuadroWs(io, ctx()).eventos[0]).toMatchObject({ tipo: 'situacao' })
    expect(pcp.lerQuadroWs(JSON.stringify({ type: 6 }) + '\u001e', ctx()).eventos).toHaveLength(0)
  })

  it('lance automático recusado com mensagem clara', () => {
    expect(() => licitanet.codigoEnviarLance({})).toThrow(/ainda não estão disponíveis/)
  })
})
