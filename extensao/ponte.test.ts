import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const codigo = readFileSync(new URL('./ponte.js', import.meta.url), 'utf8')
const idCompra = '98696905001182026'
const pedido = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'

function montarPonte() {
  const origin = 'https://licitaforce.com.br'
  const aoEnviar = vi.fn<(m: Record<string, unknown>) => Promise<{ ok: boolean }>>().mockResolvedValue({ ok: true })
  const postar = vi.fn()
  let temporizador: () => Promise<void>
  let daPagina: (e: unknown) => Promise<void>
  let doWorker: (m: unknown) => void
  const parar = vi.fn()
  const window = { postMessage: postar, addEventListener: (_: string, ouvir: typeof daPagina) => { daPagina = ouvir } }
  runInNewContext(codigo, {
    window, location: { origin },
    setInterval: (funcao: typeof temporizador) => { temporizador = funcao; return 1 }, clearInterval: parar,
    chrome: { runtime: { getManifest: () => ({ version: '1.0.2' }), sendMessage: aoEnviar, onMessage: { addListener: (ouvir: typeof doWorker) => { doWorker = ouvir } } } },
  })
  const enviarDaPagina = (dados: Record<string, unknown>) => daPagina({ source: window, origin, data: { origem: 'licitaforce', ...dados } })
  return { postar, aoEnviar, parar, verificar: () => temporizador(), receber: (dados: unknown) => doWorker({ paraPagina: dados }),
    buscar: () => enviarDaPagina({ tipo: 'buscar-propostas-v2', pedido, idCompra, itens: [1], visivel: true }),
    mostrar: () => enviarDaPagina({ tipo: 'mostrar-portal', pedido, idCompra }), }
}

const esperarMensagem = async () => { await Promise.resolve() }

describe('ponte da extensão no LicitaForce', () => {
  it('informa se o navegador recusou a busca e permite uma nova tentativa', async () => {
    const ponte = montarPonte()
    ponte.aoEnviar.mockRejectedValueOnce(new Error('worker indisponível'))
    await ponte.buscar()
    await esperarMensagem()
    expect(ponte.postar).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: 'erro', idCompra, pedido }), 'https://licitaforce.com.br')
    expect(ponte.parar).toHaveBeenCalledOnce()
    await ponte.buscar()
    expect(ponte.aoEnviar).toHaveBeenCalledTimes(2)
  })

  it('avisa quando o Chrome interrompe o processo enquanto o portal está aberto', async () => {
    const ponte = montarPonte()
    await ponte.buscar()
    expect(ponte.aoEnviar).toHaveBeenCalledWith({ tipo: 'buscar', pedido, idCompra, itens: [1], visivel: true })
    await ponte.verificar()
    expect(ponte.postar).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: 'conexao', pedido }), 'https://licitaforce.com.br')
    ponte.aoEnviar.mockResolvedValueOnce({ ok: false })
    await ponte.verificar()
    expect(ponte.postar).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: 'erro', idCompra, pedido }), 'https://licitaforce.com.br')
    expect(ponte.parar).toHaveBeenCalledOnce()
  })

  it('mostra a aba e entrega o resultado somente ao pedido correspondente', async () => {
    const ponte = montarPonte()
    await ponte.buscar()
    await ponte.mostrar()
    expect(ponte.aoEnviar).toHaveBeenLastCalledWith({ tipo: 'mostrar', pedido })
    ponte.receber({ tipo: 'concluido', pedido: 'outro', idCompra })
    expect(ponte.postar).toHaveBeenCalledTimes(1)
    ponte.receber({ tipo: 'concluido', pedido, idCompra, itens: [{ t: 'i', n: 1, p: [{ c: '49042895000116' }] }] })
    expect(ponte.postar).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: 'concluido', pedido }), 'https://licitaforce.com.br')
    expect(ponte.parar).toHaveBeenCalledOnce()
  })
})
