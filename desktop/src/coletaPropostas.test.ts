import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const c = require('./coletaPropostas.cjs')

const proposta = (extra: Record<string, unknown>) => ({
  quantidadeOfertada: 45, marcaFabricante: 'Acer', modeloVersao: 'Aspire Go 15', declaracaoMeEpp: true,
  valores: {
    valorPropostaInicial: { valorCalculado: { valorUnitario: 5015.5, valorTotal: 225697.5 } },
    valorPropostaInicialOuLances: { valorCalculado: { valorUnitario: 4850, valorTotal: 218250 } },
  },
  participante: { identificacao: '50192873000111', nome: 'ALL EMPREENDIMENTOS LTDA', endereco: { uf: 'TO' } },
  ...extra,
})

describe('coleta de propostas pelo app', () => {
  it('reduz a resposta do portal ao formato curto, com colocação só quando o portal publica', () => {
    const item = c.reduzir({ numero: 1, descricao: 'Notebook', propostasItem: [
      proposta({ situacao: '2', motivoDesclassificacao: 'Licitante deu proposta para outro item' }),
      proposta({ situacao: '6', classificacao: 1, participante: { identificacao: '51.903.115/0001-27', nome: 'VCOMEX', endereco: { uf: 'PA' } } }),
    ] }, 1)
    expect(item).toMatchObject({ t: 'i', n: 1, d: 'Notebook' })
    expect(item.p[0]).toMatchObject({ c: '50192873000111', cl: null, st: '2', mo: 'Licitante deu proposta para outro item', v: 4850, vi: 5015.5, ma: 'Acer', mod: 'Aspire Go 15', q: 45, uf: 'TO', me: true })
    expect(item.p[1]).toMatchObject({ c: '51903115000127', cl: 1, st: '6', mo: null })
  })

  it('ignora respostas sem lista de propostas e limpa os números de item', () => {
    expect(c.reduzir({ numero: 1 }, 1)).toBeNull()
    expect(c.itensDoPedido([3, 1, 1, 0, -2, 2.5, 7])).toEqual([1, 3, 7])
    expect(c.urlItem('92554305900072026', 4)).toBe('https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra/item/4?compra=92554305900072026')
    expect(c.RE_PROPOSTAS.exec('https://x/comprasnet-fase-externa/api/public/v1/compras/92554305900072026/itens/12/propostas?captcha=abc')?.slice(1)).toEqual(['92554305900072026', '12'])
  })

  it('envia ao LicitaForce com o login do programa e repassa o erro do servidor', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ novos: 2 }), { status: 200 }))
    await expect(c.enviar({ siteUrl: 'https://licitaforce.com.br/', token: 'tok', idCompra: '92554305900072026', itens: [{ n: 1 }], fetch: f })).resolves.toEqual({ novos: 2 })
    expect(f).toHaveBeenCalledWith('https://licitaforce.com.br/api/atas?acao=propostas&idCompra=92554305900072026', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }))
    const recusa = vi.fn(async () => new Response(JSON.stringify({ error: 'Muitos envios' }), { status: 429 }))
    await expect(c.enviar({ siteUrl: 'https://x', token: 't', idCompra: '1', itens: [], fetch: recusa })).rejects.toThrow('Muitos envios')
  })

  it('não abre janela para pedido sem itens ou com compra inválida', async () => {
    const criarJanela = vi.fn()
    expect(await c.coletarCompra({ idCompra: 'abc', itens: [1], criarJanela })).toEqual({ itens: [], faltaram: 1, verificacao: false })
    expect(await c.coletarCompra({ idCompra: '92554305900072026', itens: [], criarJanela })).toEqual({ itens: [], faltaram: 0, verificacao: false })
    expect(criarJanela).not.toHaveBeenCalled()
  })
})
