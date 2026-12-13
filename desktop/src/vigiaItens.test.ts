import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const vi_ = require('./vigiaItens.cjs')

const ORIGEM = 'https://cnetmobile.estaleiro.serpro.gov.br'
const CHAVE = '15841905900122026'
const MEU = '12345678000190'
const agora = new Date('2026-12-11T15:00:00Z')
const url = (n: number, r: string) => `${ORIGEM}/comprasnet-fase-externa/api/v1/compras/${CHAVE}/itens/${n}/${r}`
const prop = (c: string, cl: number | null, situacao = 3, extra = {}) => ({ participante: { identificacao: c, nome: `Empresa ${c.slice(0, 2)}` }, classificacao: cl, situacao, ...extra })
const corpo = (propostas: unknown[]) => JSON.stringify({ numero: 3, descricao: 'Papel A4', propostasItem: propostas })
const ler = (n: number, propostas: unknown[], recursos: unknown = []) => vi_.lerItens([
  { url: url(n, 'propostas'), ok: true, corpo: corpo(propostas) },
  { url: url(n, 'intencoes-recurso'), ok: true, corpo: JSON.stringify(recursos) },
], [MEU])

describe('vigia dos itens monitorados', () => {
  it('valida os itens e monta os endereços do portal', () => {
    expect(vi_.itensValidos([3, '1', 3, 0, -2, 1.5, 'x'])).toEqual([1, 3])
    expect(vi_.itensValidos(Array.from({ length: 30 }, (_, i) => i + 1))).toHaveLength(20)
    expect(vi_.urlsItens(ORIGEM, CHAVE, [3])).toEqual([url(3, 'propostas'), url(3, 'intencoes-recurso')])
    expect(vi_.urlsItens('https://exemplo.com', CHAVE, [3])).toEqual([])
    expect(() => vi_.codigoLerItens(['https://exemplo.com/x'])).toThrow()
    expect(vi_.itensDevidos({ itensLidoEm: agora.getTime() - 60e3 }, agora)).toBe(false)
    expect(vi_.itensDevidos(undefined, agora)).toBe(true)
  })

  it('resume posição, situação, primeiro colocado e recursos', () => {
    const r = ler(3, [prop('99999999000199', 1), prop(MEU, 2, 3)], { lista: [{ id: 1 }] })
    expect(r['3']).toEqual({ descricao: 'Papel A4', participantes: 2, minha: { cl: 2, st: 3, mo: null }, lider: { c: '99999999000199', nm: 'Empresa 99', minha: false }, recursos: 1 })
    expect(vi_.lerItens([{ url: url(3, 'propostas'), ok: false, corpo: '' }], [MEU])).toEqual({})
    expect(ler(3, [prop(MEU, 1)], { formato: 'desconhecido' })['3'].recursos).toBeNull()
  })

  it('primeira leitura só guarda a referência', () => {
    expect(vi_.eventosItens(ler(3, [prop(MEU, 2)]), {}, { agora, chave: CHAVE })).toEqual([])
  })

  it('avisa desclassificação com motivo, mudança de posição, novo líder e recurso novo', () => {
    const antes = ler(3, [prop('99999999000199', 1), prop(MEU, 2)], [])
    const desc = vi_.eventosItens(ler(3, [prop('99999999000199', 1), prop(MEU, null, 1, { motivoDesclassificacao: 'Marca não atende.' })]), antes, { agora, chave: CHAVE })
    expect(desc).toHaveLength(1)
    expect(desc[0]).toMatchObject({ tipo: 'aviso', item: '3', autor: 'Itens monitorados', texto: 'Item 3 (Papel A4): a proposta da sua empresa foi desclassificada. Motivo: Marca não atende.', dados: { fonte: 'item', evento: 'desclassificada', nivel: 'alto' } })

    const subiu = vi_.eventosItens(ler(3, [prop(MEU, 1), prop('99999999000199', null, 1)], [{}, {}]), antes, { agora, chave: CHAVE })
    expect(subiu.map((e: { dados: { evento: string } }) => e.dados.evento)).toEqual(['posicao', 'recurso'])
    expect(subiu[0].texto).toContain('passou do 2º para o 1º lugar')
    expect(subiu[1].texto).toContain('2 novas intenções de recurso')

    const outroLider = vi_.eventosItens(ler(3, [prop('88888888000188', 1), prop('99999999000199', 2), prop(MEU, 3)], []), antes, { agora, chave: CHAVE })
    expect(outroLider.map((e: { dados: { evento: string } }) => e.dados.evento)).toEqual(['posicao', 'lider'])
    expect(outroLider[0].dados.nivel).toBe('alto') // caiu de posição
  })

  it('nada muda, nada avisa; a mesma mudança tem a mesma impressão', () => {
    const antes = ler(3, [prop(MEU, 2), prop('99999999000199', 1)], [])
    expect(vi_.eventosItens(antes, antes, { agora, chave: CHAVE })).toEqual([])
    const depois = ler(3, [prop(MEU, 1), prop('99999999000199', 2)], [])
    const a = vi_.eventosItens(depois, antes, { agora, chave: CHAVE })
    const b = vi_.eventosItens(depois, antes, { agora: new Date(agora.getTime() + 60e3), chave: CHAVE })
    expect(a[0].impressao).toBe(b[0].impressao)
  })
})
