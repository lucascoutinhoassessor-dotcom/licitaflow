import { describe, expect, it } from 'vitest'
import { concorrentesDoItem, numerosCitados } from './concorrentesItem'
import type { ItemCompraFederal, ResultadoItemFederal } from './compraFederal'
import type { AtasCompra } from './atas'

const res = (fornecedor: string, cnpj: string, ordem: number | null, valor: number, extra: Partial<ResultadoItemFederal> = {}): ResultadoItemFederal =>
  ({ fornecedor, cnpj, porte: null, quantidade: 1, valorUnitario: valor, valorTotal: valor, ordem, meEpp: false, desconto: null, situacao: 'Informado', ...extra })
const item = (numero: number, grupo: number | null, resultados: ResultadoItemFederal[] = [], cancelados: ResultadoItemFederal[] = []): ItemCompraFederal =>
  ({ numero, grupo, descricao: '', resumo: null, tipo: null, quantidade: 1, unidade: null, valorEstimado: null, sigiloso: false, situacao: null, criterio: null, beneficio: null, marca: null, resultados, cancelados })
const ata = (p: Partial<AtasCompra>): AtasCompra => ({ controle: 'x', documentos: [], ocorrencias: [], participantes: [], ...p })

describe('números citados na ata', () => {
  it('entende listas, faixas, lote e grupo', () => {
    expect([...numerosCitados('Itens 1, 3 a 5 e 9')!.numeros]).toEqual([1, 3, 4, 5, 9])
    expect(numerosCitados('Lote 2')).toMatchObject({ tipo: 'grupo' })
    expect(numerosCitados('Item 12')!.numeros.has(12)).toBe(true)
    expect(numerosCitados(null)).toBeNull()
  })
})

describe('concorrentes do item', () => {
  it('põe vencedora, reserva, desclassificada, inabilitada e cancelada na ordem', () => {
    const i12 = item(12, null, [res('B', '22222222000122', 2, 5000), res('A', '11111111000111', 1, 4730)], [res('Z', '99999999000199', null, 4000, { motivoCancelamento: 'Conforme solicitação.' })])
    const outro = item(13, null)
    const atas = ata({
      participantes: [
        { cnpj: '33333333000133', nome: 'C LTDA', mencoes: 1, documento: 'Ata', url: '', situacoes: [{ tipo: 'desclassificacao', itens: 'Itens 10 a 12', motivo: 'Marca fora do edital' }] },
        { cnpj: '44444444000144', nome: 'D LTDA', mencoes: 1, documento: 'Ata', url: '', situacoes: [{ tipo: 'inabilitacao', itens: 'Item 12', motivo: 'Sem atestado' }] },
        { cnpj: '55555555000155', nome: 'E LTDA', mencoes: 1, documento: 'Ata', url: '', situacoes: [{ tipo: 'desclassificacao', itens: 'Item 13', motivo: 'Outro item' }] },
        { cnpj: '66666666000166', nome: 'F LTDA', mencoes: 1, documento: 'Ata', url: '' },
      ],
    })
    const { lista, semItem } = concorrentesDoItem(i12, [i12, outro], atas)
    expect(lista.map((c) => [c.nome, c.situacao])).toEqual([['A', 'vencedora'], ['B', 'classificada'], ['C LTDA', 'desclassificacao'], ['D LTDA', 'inabilitacao'], ['Z', 'cancelado']])
    expect(lista.find((c) => c.nome === 'Z')!.motivo).toBe('Conforme solicitação.')
    // E é de outro item; F não tem item indicado e a compra tem dois itens.
    expect(semItem.map((c) => c.nome)).toEqual(['F LTDA'])
  })

  it('liga pelo grupo/lote e, com um grupo só, traz todas as citadas na ata', () => {
    const a = item(1, 1, [res('A', '11111111000111', 1, 10)]), b = item(2, 1)
    const atas = ata({
      participantes: [{ cnpj: '66666666000166', nome: 'F LTDA', mencoes: 1, documento: 'Ata', url: '', colocacao: 3 }],
      ocorrencias: [{ tipo: 'desclassificacao', empresa: 'G COMERCIO LTDA', cnpj: null, itens: 'Lote 1', data: null, motivo: 'Proposta acima do estimado', documento: 'Ata', url: '' }],
    })
    const { lista, semItem } = concorrentesDoItem(b, [a, b], atas)
    expect(lista.map((c) => [c.nome, c.situacao, c.colocacao])).toEqual([['F LTDA', 'classificada', 3], ['G COMERCIO LTDA', 'desclassificacao', null]])
    expect(semItem).toEqual([])
  })

  it('traz todas as propostas do item lidas no termo de julgamento enviado', () => {
    const i11 = item(11, null, [res('MAGIBE LTDA', '42923049000247', 1, 4730)]), i12 = item(12, null)
    const atas = ata({
      participantes: [{ cnpj: '77777777000177', nome: 'H LTDA', mencoes: 1, documento: 'Termo', url: '' }],
      itens: [
        { tipo: 'item', numero: 11, empresas: [
          { cnpj: '42923049000247', nome: 'MAGIBE', valor: 4730, situacao: 'classificada', motivo: null },
          { cnpj: '11222333000181', nome: 'ALFA LTDA', valor: 3900, situacao: 'recusa', motivo: 'Marca não atende' },
          { cnpj: '33000167000101', nome: 'BETA LTDA', valor: 5100, situacao: 'classificada', motivo: null },
        ] },
        { tipo: 'item', numero: 12, empresas: [{ cnpj: '77777777000177', nome: 'H LTDA', valor: 10, situacao: 'classificada', motivo: null }] },
      ],
    })
    const { lista, semItem } = concorrentesDoItem(i11, [i11, i12], atas)
    expect(lista.map((c) => [c.nome, c.situacao, c.valorUnitario])).toEqual([['MAGIBE LTDA', 'vencedora', 4730], ['BETA LTDA', 'classificada', 5100], ['ALFA LTDA', 'recusa', 3900]])
    // H é do item 12: não aparece como "sem item" no 11.
    expect(semItem).toEqual([])
  })

  it('não cria colocação pelo valor ou pela ordem da resposta oficial', () => {
    const i = item(1, null, [res('ALFA', '11222333000181', null, 50), res('BETA', '44555666000181', 0, 30)])
    expect(concorrentesDoItem(i, [i]).lista).toMatchObject([
      { nome: 'BETA', situacao: 'homologada', colocacao: null },
      { nome: 'ALFA', situacao: 'homologada', colocacao: null },
    ])
    expect(concorrentesDoItem(item(1, null, [i.resultados[0]]), [i]).lista).toMatchObject([
      { nome: 'ALFA', situacao: 'vencedora', colocacao: null },
    ])
  })

  it('não atribui a mesma posição geral da ata aos itens de um grupo', () => {
    const a = item(1, 1), b = item(2, 1)
    const atas = ata({ participantes: [{ cnpj: '11222333000181', nome: 'ALFA', mencoes: 1, documento: 'Ata', url: '', colocacao: 3 }] })
    expect(concorrentesDoItem(a, [a, b], atas, 'item')).toMatchObject({
      lista: [], semItem: [{ nome: 'ALFA', colocacao: null }],
    })
  })

  it('não muda a situação oficial com o que a ata diz', () => {
    const i = item(1, null, [res('A LTDA', '11111111000111', 1, 10)])
    const atas = ata({ ocorrencias: [{ tipo: 'desclassificacao', empresa: 'A LTDA', cnpj: '11111111000111', itens: 'Item 1', data: null, motivo: 'Antes do recurso', documento: 'Ata', url: '' }] })
    expect(concorrentesDoItem(i, [i], atas).lista).toMatchObject([{ situacao: 'vencedora', motivo: null }])
  })
})

describe('propostas do Compras.gov.br no item', () => {
  it('distingue o número no portal do número no PNCP e preserva a disputa do grupo separadamente', () => {
    const i1 = { ...item(1, 9, [res('ALFA', '49042895000116', 1, 0.49)]), numeroPortal: 3 }
    const e = { cnpj: '49042895000116', nome: 'ALFA', situacao: 'classificada' as const, motivo: null, valor: 0.49 }
    const atas = ata({ itens: [
      { tipo: 'grupo', numero: 9, fonte: 'portal', empresas: [{ ...e, marca: 'Marca do grupo', valor: 100 }] },
      { tipo: 'item', numero: 3, fonte: 'portal', empresas: [{ ...e, marca: 'Marca do item', modelo: 'Caneta T1', uf: 'SP' }] },
    ] })
    expect(concorrentesDoItem(i1, [i1], atas, 'item').lista).toMatchObject([{ marca: 'Marca do item', modelo: 'Caneta T1', uf: 'SP', valorUnitario: 0.49 }])
    expect(concorrentesDoItem({ ...i1, resultados: [] }, [i1], atas, 'grupo').lista).toMatchObject([{ marca: 'Marca do grupo', valorUnitario: 100 }])
  })
  it('traz todas as colocações com marca, mesmo quem não foi homologado', () => {
    const i1 = item(1, null, [res('LIBRASIL', '48943133000128', 1, 148)])
    const atas = ata({
      itens: [
        { tipo: 'item', numero: 1, empresas: [{ cnpj: '27176482000191', nome: 'X (ata)', valor: null, situacao: 'participou', motivo: null }] },
        { tipo: 'item', numero: 1, fonte: 'portal', empresas: [
          { cnpj: '48943133000128', nome: 'LIBRASIL', valor: 148, situacao: 'classificada', motivo: null, colocacao: 1, marca: 'Teca', adjudicada: true },
          { cnpj: '27176482000191', nome: 'DOUGLAS', valor: 149, situacao: 'classificada', motivo: null, colocacao: 2, marca: 'SL' },
          { cnpj: '64655198000124', nome: 'GARDA', valor: 179.82, situacao: 'classificada', motivo: null, colocacao: 4, marca: 'SL Metalumi' },
          { cnpj: '61720863000128', nome: 'APEX', valor: 261, situacao: 'desclassificacao', motivo: 'acima do valor estimado.', colocacao: 8, marca: 'APEX' },
        ] },
      ],
    })
    const { lista } = concorrentesDoItem(i1, [i1], atas)
    expect(lista.map((c) => [c.nome, c.situacao, c.colocacao, c.marca, c.fonte])).toEqual([
      ['LIBRASIL', 'vencedora', 1, 'Teca', 'oficial'],
      ['DOUGLAS', 'classificada', 2, 'SL', 'portal'],
      ['GARDA', 'classificada', 4, 'SL Metalumi', 'portal'],
      ['APEX', 'desclassificacao', 8, 'APEX', 'portal'],
    ])
  })
})

it('usa o número do Compras.gov e não empresta motivo ou preço de outro item ou situação', () => {
  const alvo = { ...item(1, null), numeroPortal: 12 }
  const cnpj = '48943133000128'
  const dados = ata({ itens: [
    { tipo: 'item', fonte: 'portal', numero: 1, empresas: [{ cnpj, nome: 'Empresa', valor: 10, situacao: 'desclassificacao', motivo: 'Outro item' }] },
    { tipo: 'item', fonte: 'portal', numero: 12, empresas: [{ cnpj, nome: 'Empresa', valor: null, situacao: 'classificada', motivo: null }] },
    { tipo: 'item', numero: 1, empresas: [{ cnpj, nome: 'Empresa', valor: 20, situacao: 'recusa', motivo: 'Outra situação' }] },
  ] })
  expect(concorrentesDoItem(alvo, [alvo], dados, 'item').lista).toMatchObject([
    { cnpj, situacao: 'classificada', valorUnitario: null, motivo: null, fonte: 'portal' },
  ])
})

it('em duas atas conflitantes, a situação promovida não herda preço, colocação nem motivo da outra', () => {
  const alvo = item(1, null)
  const cnpj = '48943133000128'
  const classificada = { tipo: 'item' as const, numero: 1, empresas: [
    { cnpj, nome: 'Empresa', valor: 20, valorTotal: 200, valorInicial: 22, colocacao: 2, situacao: 'classificada' as const, motivo: 'Outro evento' },
  ] }
  const desclassificada = { tipo: 'item' as const, numero: 1, empresas: [
    { cnpj, nome: 'Empresa', valor: null, valorTotal: 180, situacao: 'desclassificacao' as const, motivo: 'Motivo da decisão' },
  ] }
  for (const itens of [[classificada, desclassificada], [desclassificada, classificada]]) {
    expect(concorrentesDoItem(alvo, [alvo], ata({ itens }), 'item').lista).toMatchObject([
      { cnpj, situacao: 'desclassificacao', valorUnitario: null, valorTotal: 180, colocacao: null, motivo: 'Motivo da decisão', fonte: 'ata' },
    ])
  }
})

it('reaproveita propostas da compra confirmada só com o vínculo oficial do item ou grupo', async () => {
  const { atasComItensDoPortalConfirmados } = await import('./concorrentesItem')
  const a = ata({ itens: [
    { tipo: 'item', numero: 11, fonte: 'portal', empresas: [] },
    { tipo: 'item', numero: 12, fonte: 'portal', empresas: [] },
    { tipo: 'grupo', numero: 1, fonte: 'portal', empresas: [] },
    { tipo: 'grupo', numero: 2, fonte: 'portal', empresas: [] },
    { tipo: 'item', numero: 90, empresas: [] },
  ] })
  expect(atasComItensDoPortalConfirmados(a,true,[11],[1])?.itens?.map(i => [i.tipo,i.numero])).toEqual([['item',11],['grupo',1],['item',90]])
  expect(atasComItensDoPortalConfirmados(a,false,[11],[1])?.itens?.map(i => i.numero)).toEqual([90])
  expect(atasComItensDoPortalConfirmados(a,true,[],[])?.itens?.map(i => i.numero)).toEqual([90])
})

it('vincula decisões do termo ao número do portal e nunca ao sequencial de outro item', async () => {
  const { decisoesDoEscopo } = await import('./concorrentesItem')
  const decisao = { tipo:'item' as const, numero:11, cnpj:'48943133000128', nome:'Empresa decidida', situacao:'inabilitacao' as const, data:'19/11/2026 12:05:00', motivo:'Sem documento exigido', documento:'Termo oficial', url:null }
  const dados = ata({decisoes:[decisao,decisao,{...decisao,numero:12,nome:'Outra empresa'},{...decisao,tipo:'grupo',nome:'Não é do item'}]})
  const alvo = {...item(12,null),numeroPortal:11}
  const outro = {...item(11,null),numeroPortal:12}
  expect(decisoesDoEscopo(dados,'item',11)).toEqual([decisao])
  expect(concorrentesDoItem(alvo,[alvo,outro],dados,'item').lista).toMatchObject([{nome:'Empresa decidida',situacao:'inabilitacao'}])
  expect(concorrentesDoItem(outro,[alvo,outro],dados,'item').lista).toMatchObject([{nome:'Outra empresa'}])
  expect(concorrentesDoItem({...alvo,numeroPortal:null},[alvo,outro],dados,'item').lista).toEqual([])
})

it('na ficha associa termo oficial ao número do Compras.gov, sem misturar itens vizinhos', () => {
  const i11 = { ...item(1, null), numeroPortal: 11 }
  const i12 = { ...item(11, null), numeroPortal: 12 }
  const fontes = ata({ itens: [
    { tipo: 'item', numero: 11, fonte: 'termo-comprasgov', empresas: [{cnpj:'42923049000247', nome:'ALFA', valor:null, situacao:'desclassificacao', motivo:null}] },
    { tipo: 'item', numero: 12, fonte: 'termo-comprasgov', empresas: [{cnpj:'33000167000101', nome:'BETA', valor:null, situacao:'participou', motivo:null}] },
  ] })
  expect(concorrentesDoItem(i11, [i11, i12], fontes, 'item').lista.map(p => p.nome)).toEqual(['ALFA'])
  expect(concorrentesDoItem(i12, [i11, i12], fontes, 'item').lista.map(p => p.nome)).toEqual(['BETA'])
})

describe('propostas oficiais dos dados abertos', () => {
  it('mostram todas as colocações e recebem a marca capturada no portal', () => {
    const alvo = { ...item(1, null), numeroPortal: 7 }
    const dadosAbertos = { tipo: 'item' as const, numero: 7, fonte: 'dados-abertos' as const, empresas: [
      { cnpj: '48943133000128', nome: 'LIBRASIL', valor: 148, valorInicial: 150, situacao: 'classificada' as const, motivo: null, colocacao: 1, adjudicada: true },
      { cnpj: '27176482000191', nome: 'DOUGLAS', valor: 149, situacao: 'classificada' as const, motivo: null, colocacao: 2 },
      { cnpj: '61720863000128', nome: 'APEX', valor: 120, situacao: 'desclassificacao' as const, motivo: 'Motivo não publicado nos dados abertos.', colocacao: null },
    ] }
    const portal = { tipo: 'item' as const, numero: 7, fonte: 'portal' as const, empresas: [
      { cnpj: '27176482000191', nome: 'DOUGLAS', valor: 149, situacao: 'classificada' as const, motivo: null, colocacao: 2, marca: 'SL' },
    ] }
    const { lista } = concorrentesDoItem(alvo, [alvo], ata({ itens: [dadosAbertos, portal] }))
    expect(lista.map((c) => [c.nome, c.situacao, c.colocacao, c.marca ?? null])).toEqual([
      ['LIBRASIL', 'vencedora', 1, null],
      ['DOUGLAS', 'classificada', 2, 'SL'],
      ['APEX', 'desclassificacao', null, null],
    ])
  })

  it('usam a numeração do portal: não se confundem com outro item', () => {
    const alvo = { ...item(1, null), numeroPortal: 7 }
    const outro = { tipo: 'item' as const, numero: 1, fonte: 'dados-abertos' as const, empresas: [{ cnpj: '48943133000128', nome: 'X', valor: 1, situacao: 'classificada' as const, motivo: null, colocacao: 1 }] }
    expect(concorrentesDoItem(alvo, [alvo], ata({ itens: [outro] })).lista).toEqual([])
  })
})
