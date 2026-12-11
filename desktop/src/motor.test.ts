import { describe, expect, it } from 'vitest'
import motor from './motor.cjs'
import cg from './conectores/comprasgov.cjs'

const { decidir } = motor
const aberto = { fase: 'Em disputa aberta', melhor: 10, meu: 12, posicao: 3 }
const cfg = { ligado: true, minimo: 8, desconto: 0.5 }

describe('motor de lances', () => {
  it('parado, sem mínimo ou sem desconto não dá lance', () => {
    expect(decidir({ ...cfg, ligado: false }, aberto).acao).toBe('parado')
    expect(decidir({ ...cfg, minimo: null }, aberto).acao).toBe('erro')
    expect(decidir({ ...cfg, desconto: 0 }, aberto).acao).toBe('erro')
  })

  it('cobre o melhor lance com o desconto', () => {
    expect(decidir(cfg, aberto)).toMatchObject({ acao: 'enviar', valor: 9.5 })
    expect(decidir({ ...cfg, tipoDesconto: 'percentual', desconto: 1 }, aberto)).toMatchObject({ acao: 'enviar', valor: 9.9 })
  })

  it('nunca desce abaixo do mínimo: vai no mínimo quando ainda cobre, senão para', () => {
    expect(decidir({ ...cfg, minimo: 9.8 }, aberto)).toMatchObject({ acao: 'enviar', valor: 9.8 })
    expect(decidir({ ...cfg, minimo: 10 }, aberto).acao).toBe('limite')
    expect(decidir({ ...cfg, minimo: 11 }, aberto).acao).toBe('limite')
  })

  it('respeita a variação mínima do item e as casas decimais', () => {
    expect(decidir({ ...cfg, desconto: 0.01 }, { ...aberto, variacao: 0.2 })).toMatchObject({ valor: 9.8 })
    expect(decidir({ ...cfg, desconto: 1, tipoDesconto: 'percentual' }, { ...aberto, melhor: 10.1234 })).toMatchObject({ valor: 10.02 })
    expect(decidir({ ...cfg, desconto: 1, tipoDesconto: 'percentual', casas4: true }, { ...aberto, melhor: 10.1234 })).toMatchObject({ valor: 10.0221 })
  })

  it('não dá lance quem está ganhando, com item fechado ou durante o envio', () => {
    expect(decidir(cfg, { ...aberto, posicao: 1 }).acao).toBe('esperar')
    expect(decidir(cfg, { ...aberto, meu: 10 }).acao).toBe('esperar')
    expect(decidir(cfg, { ...aberto, fase: 'Encerrado' }).acao).toBe('esperar')
    expect(decidir(cfg, { ...aberto, fase: 'Aguardando disputa' }).acao).toBe('esperar')
    expect(decidir(cfg, aberto, { enviando: true }).acao).toBe('esperar')
  })

  it('respeita o intervalo mínimo entre os próprios lances', () => {
    const agora = 1_000_000
    expect(decidir(cfg, aberto, { ultimoEnvio: agora - 2000 }, agora)).toMatchObject({ acao: 'esperar' })
    expect(decidir(cfg, aberto, { ultimoEnvio: agora - 21000 }, agora)).toMatchObject({ acao: 'enviar' })
    expect(decidir({ ...cfg, intervaloSeg: 600 }, aberto, { ultimoEnvio: agora - 3000 }, agora)).toMatchObject({ acao: 'enviar' })
    expect(decidir(cfg, { ...aberto, intervaloMinimoSeg: 20 }, { ultimoEnvio: agora - 4000 }, agora).acao).toBe('esperar')
  })

  it('modo "só no fim" espera a fase final', () => {
    expect(decidir({ ...cfg, soNoFim: true }, aberto).acao).toBe('esperar')
    expect(decidir({ ...cfg, soNoFim: true }, { ...aberto, fase: 'Encerramento aleatório' }).acao).toBe('enviar')
  })
})

describe('envio do lance pela página', () => {
  it('monta o código só com endereço e valores válidos, sem expor o token', () => {
    const codigo = cg.codigoEnviarLance({ apiBase: 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-disputa/api', chave: '15841905900122026', item: '3', valor: 9.5, faseBruta: 'AB' })
    expect(codigo).toContain('/v1/compras/15841905900122026/itens/3/lances')
    expect(codigo).toContain('sessionStorage.getItem')
    expect(codigo).toContain('\\"valorInformado\\":9.5')
    expect(() => cg.codigoEnviarLance({ apiBase: 'https://exemplo.com/x', chave: '15841905900122026', item: '3', valor: 1 })).toThrow()
    expect(() => cg.codigoEnviarLance({ apiBase: 'https://a.gov.br/comprasnet-disputa/api', chave: '1', item: '3', valor: 1 })).toThrow()
    expect(() => cg.codigoEnviarLance({ apiBase: 'https://a.gov.br/comprasnet-disputa/api', chave: '15841905900122026', item: '3', valor: -1 })).toThrow()
  })

  it('guarda os itens por pregão, com o endereço da API visto', () => {
    const ctx = { estado: new Map(), empresas: [], agora: new Date() }
    const url = 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-disputa/api/v1/compras/15841905900122026/itens/em-disputa'
    cg.lerResposta(url, [{ numero: 1, descricao: 'Papel A4', faseItem: 'AB', situacao: 'Em disputa aberta', melhorValor: 10 }], ctx)
    cg.lerResposta(url.replace('15841905900122026', '99999905000012026'), [{ numero: 1, situacao: 'Aguardando disputa', melhorValor: 50 }], ctx)
    const itens = cg.itensDe(ctx, '15841905900122026')
    expect(itens).toHaveLength(1)
    expect(itens[0]).toMatchObject({ item: '1', descricao: 'Papel A4', melhor: 10, faseBruta: 'AB', apiBase: 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-disputa/api' })
    expect(cg.itensDe(ctx, '99999905000012026')[0].melhor).toBe(50)
  })
})

import estr from './estrategias.cjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
describe('estratégias da tela', () => {
  it('aceita só campos conhecidos e valores válidos', () => {
    expect(estr.limparEstrategia({ minimo: '3,99', desconto: '1,5', ligado: true, tipoDesconto: 'x', intervaloSeg: 1, outro: 'y' } as never))
      .toEqual({ minimo: 3.99, desconto: 1.5, ligado: true, tipoDesconto: 'valor' })
    expect(estr.limparEstrategia({ minimo: '-1', ligado: 'sim' } as never)).toEqual({ minimo: null, ligado: false })
  })
})

describe('tempos em milissegundos', () => {
  const agora = 2_000_000
  const sala = { ...aberto, melhorDesde: agora - 100 }
  it('reação: espera X ms depois do lance do concorrente', () => {
    expect(decidir({ ...cfg, reacaoMs: 300 }, sala, {}, agora).acao).toBe('esperar')
    expect(decidir({ ...cfg, reacaoMs: 300 }, sala, {}, agora + 250)).toMatchObject({ acao: 'enviar', valor: 9.5 })
    expect(decidir({ ...cfg, reacaoMs: 0 }, sala, {}, agora).acao).toBe('enviar')
  })
  it('intervalo próprio em ms nunca fica abaixo do mínimo do portal', () => {
    expect(decidir({ ...cfg, intervaloMs: 5000 }, aberto, { ultimoEnvio: agora - 4000 }, agora).acao).toBe('esperar')
    expect(decidir({ ...cfg, intervaloMs: 5000 }, aberto, { ultimoEnvio: agora - 5001 }, agora).acao).toBe('enviar')
    expect(decidir({ ...cfg, intervaloMs: 500 }, { ...aberto, intervaloMinimoSeg: 3 }, { ultimoEnvio: agora - 1000 }, agora).acao).toBe('esperar')
  })
  it('lance faltando X ms para o fim da contagem, pelo relógio do portal', () => {
    const fim = { ...aberto, fimContagem: agora + 1500 }
    expect(decidir({ ...cfg, faltandoMs: 800 }, aberto, {}, agora).acao).toBe('esperar')
    expect(decidir({ ...cfg, faltandoMs: 800 }, fim, {}, agora).acao).toBe('esperar')
    expect(decidir({ ...cfg, faltandoMs: 800 }, fim, {}, agora + 800).acao).toBe('enviar')
    // Relógio do portal 1 s adiantado: já falta só 500 ms.
    expect(decidir({ ...cfg, faltandoMs: 800 }, fim, { relogioMs: 1000 }, agora).acao).toBe('enviar')
  })
  it('sem posição, o seu melhor lance basta para confirmar a sala', () => {
    const recente = { fase: 'Em disputa', melhor: 10, meu: 12, atualizadoEm: new Date(agora).toISOString() }
    expect(decidir(cfg, recente, { exigirRecencia: true }, agora).acao).toBe('enviar')
    expect(decidir(cfg, { ...recente, meu: undefined }, { exigirRecencia: true }, agora).acao).toBe('esperar')
  })
  it('a tela guarda só o "faltando"; reação e intervalo vêm do master', () => {
    expect(estr.limparEstrategia({ reacaoMs: '350', intervaloMs: '1.500', faltandoMs: '' } as never)).toEqual({ faltandoMs: 0 })
    expect(estr.limparEstrategia({ reacaoMs: -5, faltandoMs: 9e9 } as never)).toEqual({ faltandoMs: 600000 })
    expect(estr.limparAjuste({ reacao_ms: 350, intervalo_ms: '1.500' })).toEqual({ reacaoMs: 350, intervaloMs: 1500 })
    expect(estr.limparAjuste({ reacao_ms: -5, intervalo_ms: 9e9 })).toEqual({ reacaoMs: 0, intervaloMs: 600000 })
  })
  it('o ajuste do master vale para todos os itens e ignora o que estava gravado no item', () => {
    const e = estr.criarEstrategias(fs.mkdtempSync(path.join(os.tmpdir(), 'pav-aj-')))
    e.mudar('comprasgov', 'X', '1', { minimo: 5, reacaoMs: 9999 } as never)
    expect(e.de('comprasgov', 'X', '1')).toMatchObject({ minimo: 5, reacaoMs: 0, intervaloMs: 0 })
    expect(e.definirAjuste({ reacao_ms: 300, intervalo_ms: 4000 })).toBe(true)
    expect(e.definirAjuste({ reacao_ms: 300, intervalo_ms: 4000 })).toBe(false)
    expect(e.de('comprasgov', 'X', '1')).toMatchObject({ minimo: 5, reacaoMs: 300, intervaloMs: 4000 })
    expect(e.de('comprasgov', 'Y', '2')).toMatchObject({ reacaoMs: 300, intervaloMs: 4000 })
  })
})
