import { describe, expect, it } from 'vitest'
import { criarFilaChat, enderecoCompra, ESPERA_AJUDA_MS, ESPERA_MS, INTERVALO_PAGINA_MS, MAX_PAGINAS, TENTAR_ABRIR_MS } from './filaChat.js'

/** Efeitos falsos: guarda o que a fila pediu, responde às ações na aba e deixa os relógios rodarem na mão. */
function montar({ abre = () => true, proxima = () => true }: { abre?: () => boolean; proxima?: () => boolean } = {}) {
  const log: string[] = []
  const avisos: Record<string, unknown>[] = []
  let relogios: { id: number; ms: number; fn: () => void }[] = []
  let seq = 0
  const fila = criarFilaChat({
    abrirAba: async (url: string, visivel: boolean) => { log.push(`abrir ${url}${visivel ? ' visivel' : ''}`); return 99 },
    mostrarAba: () => log.push('mostrar'),
    fecharAba: () => log.push('fechar'),
    avisar: (_origem: number, dados: Record<string, unknown>) => avisos.push(dados),
    pedirAba: async (_aba: number, msg: { acaoChat: string }) => { log.push(msg.acaoChat); return { ok: msg.acaoChat === 'abrir' ? abre() : proxima() } },
    agendar: (ms: number, fn: () => void) => { const id = ++seq; relogios.push({ id, ms, fn }); return id },
    cancelar: (id: number) => { relogios = relogios.filter((r) => r.id !== id) },
  })
  const rodar = async (ms: number) => {
    const r = relogios.find((x) => x.ms === ms)
    if (!r) throw new Error(`sem relógio de ${ms}`)
    relogios = relogios.filter((x) => x !== r)
    r.fn()
    await espera()
  }
  return { fila, log, avisos, rodar, relogios: () => relogios }
}
const ID = '99019205900062024'
const espera = () => new Promise((r) => setTimeout(r, 0))
const msg = (n: number) => ({ texto: `Mensagem ${n}`, data: `2024-06-18T15:${String(n).padStart(2, '0')}:00`, autor: 'Pregoeiro', item: null })

describe('fila do chat público', () => {
  it('abre a compra, clica na carta, passa as páginas e entrega as mensagens sem repetir', async () => {
    const paginas = [true, false]
    const { fila, log, avisos, rodar } = montar({ proxima: () => paginas.shift() ?? false })
    fila.ler(ID, 7, { pedido: 'p1', visivel: true })
    await espera()
    expect(log).toEqual([`abrir ${enderecoCompra(ID)} visivel`])
    await rodar(TENTAR_ABRIR_MS)
    expect(log.at(-1)).toBe('abrir')
    fila.chat(99, ID, [msg(1), msg(2)])
    fila.chat(99, ID, [msg(1), msg(2)]) // a página repetiu a mesma resposta
    await rodar(INTERVALO_PAGINA_MS)
    expect(log.at(-1)).toBe('proxima')
    fila.chat(99, ID, [msg(2), msg(3)])
    await rodar(INTERVALO_PAGINA_MS)
    expect(log.slice(-2)).toEqual(['proxima', 'fechar'])
    const fim = avisos.at(-1) as { tipo: string; mensagens: unknown[]; paginas: number; parcial: boolean; pedido: string }
    expect(fim).toMatchObject({ tipo: 'concluido', paginas: 2, parcial: false, pedido: 'p1' })
    expect(fim.mensagens).toHaveLength(3)
  })

  it('termina quando a página seguinte só repete mensagens já vistas', async () => {
    const { fila, avisos, rodar } = montar()
    fila.ler(ID, 7, { pedido: 'p1' })
    await espera()
    await rodar(TENTAR_ABRIR_MS)
    fila.chat(99, ID, [msg(1)])
    await rodar(INTERVALO_PAGINA_MS)
    fila.chat(99, ID, [msg(1)])
    expect(avisos.at(-1)).toMatchObject({ tipo: 'concluido', paginas: 2 })
  })

  it('procura a carta enquanto a página carrega e mostra a aba para a verificação do portal', async () => {
    let pronta = false
    const { fila, log, avisos, rodar } = montar({ abre: () => pronta })
    fila.ler(ID, 7, { pedido: 'p1' })
    await espera()
    for (let t = 0; t < ESPERA_MS; t += TENTAR_ABRIR_MS) await rodar(TENTAR_ABRIR_MS)
    expect(log).toContain('mostrar')
    expect(avisos.some((a) => a.tipo === 'ajuda')).toBe(true)
    pronta = true
    await rodar(TENTAR_ABRIR_MS)
    fila.chat(99, ID, [msg(1)])
    expect(avisos.at(-1)).toMatchObject({ tipo: 'progresso-chat', paginas: 1, mensagens: 1 })
  })

  it('sem chat depois da verificação, encerra com erro e libera a próxima leitura da fila', async () => {
    const { fila, avisos, rodar } = montar()
    fila.ler(ID, 7, { pedido: 'p1' })
    fila.ler('15841905900122026', 8, { pedido: 'p2' })
    await espera()
    expect(avisos.find((a) => a.pedido === 'p2')).toMatchObject({ tipo: 'fila', posicao: 1 })
    await rodar(TENTAR_ABRIR_MS)
    await rodar(ESPERA_MS)
    await rodar(ESPERA_AJUDA_MS)
    expect(avisos.find((a) => a.pedido === 'p1' && a.tipo === 'erro')).toBeTruthy()
    expect(fila.estado()).toMatchObject({ idCompra: '15841905900122026' })
  })

  it('para no limite de páginas e avisa que a leitura é parcial', async () => {
    const { fila, avisos, rodar } = montar()
    fila.ler(ID, 7, { pedido: 'p1' })
    await espera()
    await rodar(TENTAR_ABRIR_MS)
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      fila.chat(99, ID, [msg(p)])
      await rodar(INTERVALO_PAGINA_MS)
    }
    expect(avisos.at(-1)).toMatchObject({ tipo: 'concluido', paginas: MAX_PAGINAS, parcial: true })
  })

  it('ignora respostas de outra aba, de outra compra e antes de abrir a carta', async () => {
    const { fila, rodar } = montar()
    fila.ler(ID, 7, { pedido: 'p1' })
    await espera()
    fila.chat(99, ID, [msg(1)]) // a carta ainda não foi aberta
    await rodar(TENTAR_ABRIR_MS)
    fila.chat(55, ID, [msg(1)])
    fila.chat(99, '15841905900122026', [msg(1)])
    expect(fila.estado()).toMatchObject({ paginas: 0 })
    expect(fila.ler('123', 7)).toBe(false)
  })

  it('fechar a aba do portal no meio entrega o que já foi lido', async () => {
    const { fila, avisos, rodar } = montar()
    fila.ler(ID, 7, { pedido: 'p1' })
    await espera()
    await rodar(TENTAR_ABRIR_MS)
    fila.chat(99, ID, [msg(1)])
    fila.abaFechada(99)
    expect(avisos.at(-1)).toMatchObject({ tipo: 'concluido', paginas: 1 })
    expect(fila.estado()).toBeNull()
  })
})
