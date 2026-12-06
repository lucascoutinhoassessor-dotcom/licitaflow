import { describe, expect, it } from 'vitest'
import { formatarTelefone, itensDaOportunidade, itensDoProcesso, linkWhatsapp } from './fornecedoresIA'
import type { ProcessoItem } from '@/types/db'

describe('itens da busca de fornecedores', () => {
  it('usa o código exato do edital e separa os itens sem código', () => {
    const r = itensDaOportunidade([
      { numeroItem: 1, descricao: 'Papel  A4', quantidade: 100, unidadeMedida: 'RESMA', valorUnitarioEstimado: 25, materialOuServico: 'M', catalogoCodigoItem: '461776', catalogo: { id: 1, nome: 'Compras.gov.br' } },
      { numeroItem: 2, descricao: 'Item de outro catálogo', valorUnitarioEstimado: 1, materialOuServico: 'M', catalogoCodigoItem: '99', catalogo: { id: 2, nome: 'Outro' } },
      { numeroItem: 3, descricao: 'Limpeza', valorUnitarioEstimado: 1, materialOuServico: 'S', catalogoCodigoItem: '3840' },
    ])
    expect(r.itens).toEqual([
      { tipo: 'M', codigo: 461776, exato: true, descricao: 'Papel A4', unidade: 'RESMA', quantidade: 100, numero: 1 },
      { tipo: 'S', codigo: 3840, exato: true, descricao: 'Limpeza', unidade: null, quantidade: null, numero: 3 },
    ])
    expect(r.semCodigo).toEqual([{ descricao: 'Item de outro catálogo', numero: 2 }])
  })

  it('no processo, prefere o código do edital, depois o do estudo e por último a família', () => {
    const item = (extra: Partial<ProcessoItem>) => ({ id: 'x', numero_item: 1, descricao: 'Papel', unidade: 'RESMA', quantidade: 10, catalogo_tipo: null, catalogo_codigo: null, mercado: null, ...extra }) as ProcessoItem
    const r = itensDoProcesso([
      item({ numero_item: 1 }),
      item({ numero_item: 2, catalogo_tipo: 'M', catalogo_codigo: 5308, mercado: { base: 'item_exato', codigo_item: 461776 } as ProcessoItem['mercado'] }),
      item({ numero_item: 3, catalogo_tipo: 'M', catalogo_codigo: 5308 }),
      item({ numero_item: 4 }),
    ], new Map([[1, { tipo: 'M' as const, codigo: 111 }]]))
    expect(r.itens.map((i) => [i.numero, i.codigo, i.exato])).toEqual([[1, 111, true], [2, 461776, true], [3, 5308, false]])
    expect(r.semCodigo).toEqual([{ descricao: 'Papel', numero: 4 }])
  })

  it('formata telefone e só abre WhatsApp de celular', () => {
    expect(formatarTelefone('1133334444')).toBe('(11) 3333-4444')
    expect(formatarTelefone('11987654321')).toBe('(11) 98765-4321')
    expect(linkWhatsapp('1133334444')).toBeNull()
    expect(linkWhatsapp('11987654321', 'Olá')).toBe('https://wa.me/5511987654321?text=Ol%C3%A1')
  })
})
