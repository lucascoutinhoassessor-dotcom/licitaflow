import { afterEach, describe, expect, it, vi } from 'vitest'
import { arquivosDaResposta, baixarArquivo, FalhaFonteOficial, listarArquivos, urlArquivoLocal } from './arquivosEdital'

// Resposta real do PNCP em 19/12/2026 (Pregão 9/2026, UASG 250031), com os links em www.pncp.gov.br.
const RESPOSTA_REAL = [
  { sequencialDocumento: 1, tipoDocumentoNome: 'Termo de Referência', titulo: 'TR250031_000036_2026.pdf', statusAtivo: true, dataPublicacaoPncp: '2026-12-11T04:00:07', url: 'https://www.pncp.gov.br/pncp-api/v1/orgaos/00394544000185/compras/2026/2736/arquivos/1' },
  { sequencialDocumento: 2, tipoDocumentoNome: 'Edital', titulo: 'SEI_0059934441_Edital_16 (2).pdf', statusAtivo: true, dataPublicacaoPncp: '2026-12-11T04:00:07', url: 'https://www.pncp.gov.br/pncp-api/v1/orgaos/00394544000185/compras/2026/2736/arquivos/2' },
  { sequencialDocumento: 3, tipoDocumentoNome: 'Estudo Técnico Preliminar', titulo: '13/2026.pdf', statusAtivo: true, dataPublicacaoPncp: '2026-12-11T04:00:07', url: 'https://www.pncp.gov.br/pncp-api/v1/orgaos/00394544000185/compras/2026/2736/arquivos/3' },
]

afterEach(() => vi.restoreAllMocks())
const silenciar = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

describe('lista de documentos do PNCP', () => {
  it('aceita os links com www (antes eram todos descartados) e ordena edital, TR e ETP', () => {
    const lista = arquivosDaResposta(RESPOSTA_REAL)
    expect(lista.map((a) => a.tipo)).toEqual(['Edital', 'Termo de Referência', 'Estudo Técnico Preliminar'])
    expect(lista[0].url).toBe(RESPOSTA_REAL[1].url)
  })

  it('aceita o link antigo sem www, descarta inativos e links fora do PNCP (nada é inventado)', () => {
    const lista = arquivosDaResposta([
      { ...RESPOSTA_REAL[0], url: 'https://pncp.gov.br/pncp-api/v1/orgaos/00394544000185/compras/2026/2736/arquivos/1' },
      { ...RESPOSTA_REAL[1], statusAtivo: false },
      { ...RESPOSTA_REAL[2], url: 'https://exemplo.com/arquivo.pdf' },
    ])
    expect(lista).toHaveLength(1)
  })

  it('consulta www.pncp.gov.br direto e não usa o repasse quando a fonte responde', async () => {
    const f = vi.fn(async () => Response.json(RESPOSTA_REAL))
    const lista = await listarArquivos('00394544000185', 2026, 2736, undefined, f as unknown as typeof fetch)
    expect(lista).toHaveLength(3)
    expect(f).toHaveBeenCalledTimes(1)
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('https://www.pncp.gov.br/api/pncp/v1/orgaos/00394544000185/compras/2026/2736/arquivos')
  })

  it('falha de comunicação no navegador ("Failed to fetch") cai no repasse oficial do próprio domínio', async () => {
    const aviso = silenciar()
    const f = vi.fn(async (url: string) => { if (url.startsWith('https://')) throw new TypeError('Failed to fetch'); return Response.json(RESPOSTA_REAL) })
    const lista = await listarArquivos('00394544000185', 2026, 2736, undefined, f as unknown as typeof fetch)
    expect(lista).toHaveLength(3)
    expect((f.mock.calls[1] as unknown[])[0]).toBe('/pncp-arquivos/orgaos/00394544000185/compras/2026/2736/arquivos')
    expect(aviso.mock.calls[0][1]).toContain('"categoria":"comunicacao"')
    expect(aviso.mock.calls[0][1]).toContain('"contratacao":"00394544000185/2026/2736"')
  })

  it('204/404 = nada publicado (lista vazia), não erro', async () => {
    expect(await listarArquivos('1', 2026, 1, undefined, (async () => new Response(null, { status: 404 })) as unknown as typeof fetch)).toEqual([])
    expect(await listarArquivos('1', 2026, 1, undefined, (async () => new Response(null, { status: 204 })) as unknown as typeof fetch)).toEqual([])
  })

  it('distingue fonte indisponível, limite e comunicação, sem texto técnico na mensagem', async () => {
    silenciar()
    const indisponivel = listarArquivos('1', 2026, 1, undefined, (async () => new Response('x', { status: 503 })) as unknown as typeof fetch)
    await expect(indisponivel).rejects.toMatchObject({ categoria: 'indisponivel', status: 503 })
    const limite = listarArquivos('1', 2026, 1, undefined, (async () => new Response('x', { status: 429 })) as unknown as typeof fetch)
    await expect(limite).rejects.toMatchObject({ categoria: 'limite' })
    const rede = listarArquivos('1', 2026, 1, undefined, (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch)
    await expect(rede).rejects.toBeInstanceOf(FalhaFonteOficial)
    await expect(rede).rejects.not.toThrow(/Failed to fetch/)
  })

  it('faz no máximo duas consultas (direto + repasse) e não repete quando cancelada', async () => {
    silenciar()
    const f = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    await expect(listarArquivos('1', 2026, 1, undefined, f as unknown as typeof fetch)).rejects.toBeInstanceOf(FalhaFonteOficial)
    expect(f).toHaveBeenCalledTimes(2)
    const c = new AbortController(); c.abort()
    const g = vi.fn(async () => Response.json([]))
    await expect(listarArquivos('1', 2026, 1, c.signal, g as unknown as typeof fetch)).rejects.toBeDefined()
    expect(g).not.toHaveBeenCalled()
  })

  it('resposta em formato inesperado vira categoria "formato"', async () => {
    silenciar()
    await expect(listarArquivos('1', 2026, 1, undefined, (async () => Response.json({ erro: 1 })) as unknown as typeof fetch)).rejects.toMatchObject({ categoria: 'formato' })
  })
})

describe('download do arquivo', () => {
  it('leva links com e sem www ao repasse do próprio domínio', () => {
    expect(urlArquivoLocal(RESPOSTA_REAL[1].url)).toBe('/pncp-arquivos/orgaos/00394544000185/compras/2026/2736/arquivos/2')
    expect(urlArquivoLocal('https://pncp.gov.br/pncp-api/v1/orgaos/00394544000185/compras/2026/2736/arquivos/2')).toBe('/pncp-arquivos/orgaos/00394544000185/compras/2026/2736/arquivos/2')
    expect(urlArquivoLocal('https://exemplo.com/a.pdf')).toBe('https://exemplo.com/a.pdf')
  })

  it('baixa o PDF direto do PNCP (www) e reconhece o formato, sem passar pelo repasse', async () => {
    const f = vi.fn(async () => new Response(new TextEncoder().encode('%PDF-1.7 conteudo')))
    const r = await baixarArquivo(RESPOSTA_REAL[1].url, 'Edital', undefined, f as unknown as typeof fetch)
    expect(r.formato).toBe('pdf')
    expect(f.mock.calls.map((c) => (c as unknown[])[0])).toEqual([RESPOSTA_REAL[1].url])
  })

  it('link antigo sem www é baixado direto pelo www', async () => {
    const f = vi.fn(async () => new Response(new TextEncoder().encode('%PDF-1')))
    await baixarArquivo('https://pncp.gov.br/pncp-api/v1/orgaos/00394544000185/compras/2026/2736/arquivos/2', 'Edital', undefined, f as unknown as typeof fetch)
    expect((f.mock.calls[0] as unknown[])[0]).toBe(RESPOSTA_REAL[1].url)
  })

  it('se o acesso direto falha, usa o repasse do próprio domínio; o 422 do repasse é repetido', async () => {
    silenciar()
    vi.useFakeTimers()
    try {
      let repasse = 0
      const f = vi.fn(async (url: string) => {
        if (!url.startsWith('/')) throw new TypeError('Failed to fetch')
        return ++repasse === 1 ? new Response('x', { status: 422 }) : new Response(new TextEncoder().encode('%PDF-1'))
      })
      const p = baixarArquivo(RESPOSTA_REAL[1].url, 'Edital', undefined, f as unknown as typeof fetch)
      await vi.runAllTimersAsync()
      expect((await p).formato).toBe('pdf')
      const local = '/pncp-arquivos/orgaos/00394544000185/compras/2026/2736/arquivos/2'
      expect(f.mock.calls.map((c) => (c as unknown[])[0])).toEqual([RESPOSTA_REAL[1].url, local, local])
    } finally { vi.useRealTimers() }
  })

  it('se o PNCP direto não começa a responder em 20 s, passa ao repasse', async () => {
    silenciar()
    vi.useFakeTimers()
    try {
      const f = vi.fn((url: string, opcoes?: RequestInit) => url.startsWith('/')
        ? Promise.resolve(new Response(new TextEncoder().encode('%PDF-1')))
        : new Promise<Response>((_, falhar) => opcoes?.signal?.addEventListener('abort', () => falhar(opcoes.signal!.reason))))
      const p = baixarArquivo(RESPOSTA_REAL[1].url, 'Edital', undefined, f as unknown as typeof fetch)
      await vi.advanceTimersByTimeAsync(19_000)
      expect(f).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      expect((await p).formato).toBe('pdf')
      expect(f).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })

  it('falha de rede vira mensagem própria, com categoria, sem "Failed to fetch"', async () => {
    silenciar()
    vi.useFakeTimers()
    try {
      const p = baixarArquivo(RESPOSTA_REAL[1].url, 'Edital', undefined, (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch)
      const verificacao = expect(p).rejects.toMatchObject({ categoria: 'comunicacao', message: expect.not.stringMatching(/Failed to fetch/) })
      await vi.runAllTimersAsync()
      await verificacao
    } finally { vi.useRealTimers() }
  })
})
