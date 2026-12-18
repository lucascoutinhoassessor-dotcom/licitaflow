import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import v from './vigiaChat.cjs'
import cg from './conectores/comprasgov.cjs'

const origem = 'https://cnetmobile.estaleiro.serpro.gov.br'
const chave = '15841905900122026'
const agora = new Date('2026-12-06T15:00:00-03:00')
const part = (extra = {}) => ({ chave, origem, abertura: '2026-12-06T09:00:00', situacao: 'Publicada', ...extra })

describe('vigia do chat', () => {
  it('aprende o endereço do chat a partir do pedido real da página', () => {
    expect(v.aprenderModelo(`${origem}/comprasnet-mensagem/v2/chat/${chave}`, chave)).toBe('{origem}/comprasnet-mensagem/v2/chat/{chave}')
    expect(v.aprenderModelo(`${origem}/comprasnet-mensagem/api/v2/chat/${chave}/itens/3?pagina=1`, chave)).toBe('{origem}/comprasnet-mensagem/api/v2/chat/{chave}/itens/{item}')
    // Outros serviços, outros sites e endereços com ids de mensagem não viram modelo.
    expect(v.aprenderModelo(`${origem}/comprasnet-disputa/api/v1/compras/${chave}/itens`, chave)).toBeNull()
    expect(v.aprenderModelo(`https://exemplo.com/comprasnet-mensagem/v2/chat/${chave}`, chave)).toBeNull()
    expect(v.aprenderModelo(`${origem}/comprasnet-mensagem/v2/chat/${chave}/mensagens/123456789`, chave)).toBeNull()
  })

  it('monta os endereços por compra e por item, só no portal', () => {
    expect(v.urlsDe('{origem}/comprasnet-mensagem/v2/chat/{chave}', origem, chave)).toEqual([`${origem}/comprasnet-mensagem/v2/chat/${chave}`])
    expect(v.urlsDe('{origem}/comprasnet-mensagem/v2/chat/{chave}/itens/{item}', origem, chave, ['1', '2', '2'])).toEqual([
      `${origem}/comprasnet-mensagem/v2/chat/${chave}/itens/1`, `${origem}/comprasnet-mensagem/v2/chat/${chave}/itens/2`])
    expect(v.urlsDe('{origem}/comprasnet-mensagem/v2/chat/{chave}/itens/{item}', origem, chave, [])).toEqual([])
    expect(v.urlsDe('{origem}/comprasnet-mensagem/v2/chat/{chave}', 'https://exemplo.com', chave)).toEqual([])
  })

  it('lê mais vezes perto da sessão e para nas compras encerradas', () => {
    expect(v.intervaloDe(part(), agora)).toBe(2 * 60_000) // sessão aberta hoje
    expect(v.intervaloDe(part({ abertura: '2026-12-08T09:00:00' }), agora)).toBeNull() // sala ainda não abriu
    expect(v.intervaloDe(part({ abertura: '2026-12-01T09:00:00', julgamentoIniciado: true }), agora)).toBe(5 * 60_000)
    expect(v.intervaloDe(part({ abertura: '2026-11-20T09:00:00' }), agora)).toBe(15 * 60_000)
    expect(v.intervaloDe(part({ abertura: '2026-08-01T09:00:00' }), agora)).toBe(60 * 60_000)
    expect(v.intervaloDe(part({ homologada: true }), agora)).toBeNull()
    expect(v.intervaloDe(part({ situacao: 'Revogada' }), agora)).toBeNull()
  })

  it('escolhe as leituras vencidas, as mais atrasadas primeiro, e espaça as que falham', () => {
    const outra = '15841905900132026'
    const lista = [part(), part({ chave: outra }), part({ chave: '15841905900142026', homologada: true })]
    const t = agora.getTime()
    expect(v.devidas(lista, {}, agora).map((p: { chave: string }) => p.chave)).toEqual([chave, outra])
    expect(v.devidas(lista, { [chave]: { lidoEm: t - 60_000 } }, agora).map((p: { chave: string }) => p.chave)).toEqual([outra])
    expect(v.devidas(lista, { [chave]: { lidoEm: t - 5 * 60_000, falhas: 3 }, [outra]: { lidoEm: t } }, agora)).toEqual([])
  })

  it('o código da página só pede o serviço de mensagens e nunca devolve o token', () => {
    const codigo = v.codigoLerChat([`${origem}/comprasnet-mensagem/v2/chat/${chave}`])
    expect(codigo).toContain("sessionStorage.getItem('accessToken')")
    expect(codigo).not.toMatch(/return[^;]*\bt\b\s*[,}]/)
    expect(() => v.codigoLerChat(['https://exemplo.com/roubar'])).toThrow()
    expect(() => v.codigoLerChat([`${origem}/comprasnet-disputa/api/v1/compras/${chave}/itens/1/lances`])).toThrow()
  })

  it('reconhece uma resposta de chat', () => {
    expect(v.pareceChat('[{"mensagem":"oi"}]')).toBe(true)
    expect(v.pareceChat('{"content":[{"mensagem":"oi"}]}')).toBe(true)
    expect(v.pareceChat('<html>login</html>')).toBe(false)
    expect(v.pareceChat('{"erro":"x"}')).toBe(false)
  })

  it('primeira leitura guarda a referência sem enxurrada; depois só o que é novo', () => {
    const empresas = [{ cnpj: '12345678000190', razao_social: 'Ana Comércio de Papéis LTDA', nome_fantasia: 'Papelaria Ana' }]
    const corpo = (msgs: { dataHora: string; mensagem: string }[]) => JSON.stringify(msgs.map((m) => ({ ...m, remetente: 'Pregoeiro' })))
    const url = `${origem}/comprasnet-mensagem/v2/chat/${chave}`
    const ler = (c: string) => cg.lerResposta(url, c, { estado: new Map(), empresas, agora }).eventos
    const um = ler(corpo([
      { dataHora: '04/12/2026 10:00:00', mensagem: 'Bom dia, senhores licitantes.' },
      { dataHora: '06/12/2026 10:00:00', mensagem: 'Sessão suspensa para almoço.' },
      { dataHora: '06/12/2026 14:50:00', mensagem: 'Convoco a empresa ANA COMERCIO DE PAPEIS LTDA a enviar a proposta ajustada.' },
    ]))
    const r1 = v.separarNovos(um, undefined, agora)
    expect(r1.novos.map((e: { texto: string }) => e.texto)).toEqual(['Sessão suspensa para almoço.', 'Convoco a empresa ANA COMERCIO DE PAPEIS LTDA a enviar a proposta ajustada.'])
    expect(r1.avisar).toHaveLength(1) // só a dos últimos 30 minutos avisa
    expect(r1.vistos).toHaveLength(3)
    const dois = ler(corpo([
      { dataHora: '06/12/2026 14:50:00', mensagem: 'Convoco a empresa ANA COMERCIO DE PAPEIS LTDA a enviar a proposta ajustada.' },
      { dataHora: '06/12/2026 14:58:00', mensagem: 'Prazo de 2 horas para o envio.' },
    ]))
    const r2 = v.separarNovos(dois, { vistos: r1.vistos }, agora)
    expect(r2.novos.map((e: { texto: string }) => e.texto)).toEqual(['Prazo de 2 horas para o envio.'])
    expect(r2.avisar).toHaveLength(1)
  })

  it('guarda o modelo e as leituras no computador', () => {
    const pasta = mkdtempSync(join(tmpdir(), 'vigia-'))
    try {
      const arq = join(pasta, 'vigia.json')
      const a = v.criarVigia(arq)
      expect(a.modelos()).toEqual(v.CANDIDATOS)
      a.confirmar('{origem}/comprasnet-mensagem/v2/chat/{chave}')
      expect(a.fonteModelo).toBe('teste')
      expect(a.aprender(`${origem}/comprasnet-mensagem/api/v2/chat/${chave}/itens/1`, chave)).toBe(true)
      a.registrar(chave, { lidoEm: Date.now(), vistos: ['x'] })
      a.salvar()
      const b = v.criarVigia(arq)
      expect(b.modelo).toBe('{origem}/comprasnet-mensagem/api/v2/chat/{chave}/itens/{item}')
      expect(b.fonteModelo).toBe('portal')
      b.esquecerModelo() // aprendido do portal não é esquecido por falhas
      expect(b.modelos()).toEqual(['{origem}/comprasnet-mensagem/api/v2/chat/{chave}/itens/{item}'])
      expect(b.compras[chave].vistos).toEqual(['x'])
    } finally { rmSync(pasta, { recursive: true, force: true }) }
  })
})

it('marca sessão recusada por token ausente ou 401 geral, mas não por rede, 403 ou resposta parcial', () => {
  expect(v.sessaoRecusada([{ sessao: false, status: 0 }])).toBe(true)
  expect(v.sessaoRecusada([{ status: 401 }, { status: 401 }])).toBe(true)
  expect(v.sessaoRecusada([{ status: 401 }, { status: 200, ok: true }])).toBe(false)
  expect(v.sessaoRecusada([{ status: 403 }, { status: 0 }])).toBe(false)
  expect(v.sessaoRecusada([{ status: 401 }, { status: 0 }])).toBe(false)
  expect(v.sessaoRecusada([])).toBe(false)
})

it('só grava o cursor ao confirmar; após falha ou reabertura o portal pode fornecer os mesmos eventos', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lf-vigia-teste-'))
  try {
    const arq = join(dir, 'vigia.json')
    const conta = 'org-a:usuario-a'
    const parcial = { lidoEm: Date.now(), vistos: ['impressao-confirmada'] }
    const primeiro = v.criarVigia(arq)
    await expect(v.confirmarLeitura({
      novos: [{ impressao: 'impressao-confirmada' }],
      confirmar: async () => { throw new Error('rede caiu') },
      registrar: () => primeiro.registrar(conta + ':' + chave, parcial),
    })).rejects.toThrow('rede caiu')
    primeiro.salvar()
    const reaberto = v.criarVigia(arq)
    expect(reaberto.comprasDaConta(conta)[chave]).toBeUndefined()
    await v.confirmarLeitura({
      novos: [{ impressao: 'impressao-confirmada' }],
      confirmar: async (eventos) => { expect(eventos[0].impressao).toBe('impressao-confirmada') },
      registrar: () => reaberto.registrar(conta + ':' + chave, parcial),
    })
    reaberto.salvar()
    const depois = v.criarVigia(arq)
    expect(depois.comprasDaConta(conta)[chave]).toEqual(parcial)
    expect(depois.comprasDaConta('org-b:usuario-a')).toEqual({})
    expect(depois.comprasDaConta('org-a:usuario-b')).toEqual({})
  } finally { rmSync(dir, { force: true, recursive: true }) }
})

describe('motivoFalha', () => {
  const { motivoFalha } = v
  it('resume os status sem expor o corpo', () => {
    expect(motivoFalha([{ ok: false, status: 404 }, { ok: false, status: 404 }, { ok: false, status: 0 }])).toBe('HTTP 404 em 2 endereço(s), sem resposta (rede) em 1 endereço(s)')
    expect(motivoFalha([{ ok: true, status: 200, corpo: '<html>' }])).toBe('o portal respondeu, mas não no formato de chat (1 resposta(s): HTML (6 caracteres))')
    // Só o formato vai para o registro: nomes de campos, nunca os valores.
    expect(motivoFalha([{ ok: true, status: 200, corpo: '{"erro":"segredo"}' }, { ok: true, status: 200, corpo: '' }])).toBe('o portal respondeu, mas não no formato de chat (2 resposta(s): objeto {erro}; corpo vazio)')
    expect(motivoFalha([])).toBe('nenhum endereço do chat foi tentado')
  })
})

// Caso real de 18/12/2026: duas dispensas de 2022 (modalidade 06) presas em "seleção de fornecedores" (PD, julgamento
// iniciado, sem homologação) eram lidas a cada 5 minutos e o chat delas respondia 200 sem formato de chat.
describe('compras antigas presas em julgamento', () => {
  const hoje = new Date('2026-12-18T10:00:00-03:00')
  const dispensa = (extra = {}) => ({ chave: '39302406000132022', origem, modalidade: 6, situacao: 'Publicada', abertura: '2022-12-09T08:00:01.391351', fimDisputa: '2022-12-09T18:00:00', julgamentoIniciado: true, homologada: false, ...extra })

  it('não entram no vigia (nem geram aviso de falha)', () => {
    expect(v.intervaloDe(dispensa(), hoje)).toBeNull()
    expect(v.intervaloDe(dispensa({ chave: '24010606002972022', abertura: '2022-12-08T08:00:05.763357', fimDisputa: '2022-12-08T14:00:00' }), hoje)).toBeNull()
    expect(v.devidas([dispensa()], {}, hoje)).toEqual([])
  })

  it('continuam no vigia com diligência em andamento', () => {
    expect(v.intervaloDe(dispensa({ diligencia: true }), hoje)).toBe(5 * 60_000)
  })

  it('pregões e dispensas ativos seguem sendo lidos', () => {
    expect(v.intervaloDe(dispensa({ abertura: '2026-12-18T08:00:00', fimDisputa: null }), hoje)).toBe(2 * 60_000)
    expect(v.intervaloDe(dispensa({ abertura: '2026-11-10T09:00:00', fimDisputa: null }), hoje)).toBe(5 * 60_000) // julgamento há 38 dias
    expect(v.intervaloDe(dispensa({ abertura: '2026-08-10T09:00:00', fimDisputa: null }), hoje)).toBe(60 * 60_000) // julgamento há 4 meses
    expect(v.intervaloDe(dispensa({ abertura: '2026-08-10T09:00:00', fimDisputa: null, julgamentoIniciado: false }), hoje)).toBe(60 * 60_000)
    // A idade conta do fim da disputa quando ele é posterior à abertura.
    expect(v.intervaloDe(dispensa({ abertura: '2026-05-01T09:00:00', fimDisputa: '2026-07-01T09:00:00' }), hoje)).toBe(60 * 60_000)
    expect(v.intervaloDe(dispensa({ abertura: '2026-05-01T09:00:00', fimDisputa: null }), hoje)).toBeNull()
  })
})

describe('chatVazio', () => {
  it('aceita só respostas sem conteúdo', () => {
    for (const c of ['', '  ', 'null', '{}']) expect(v.chatVazio(c)).toBe(true)
    for (const c of ['<html></html>', '{"erro":"x"}', '[]x', 'ok']) expect(v.chatVazio(c)).toBe(false)
  })
})
