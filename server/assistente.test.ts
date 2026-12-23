import { describe, expect, it, vi } from 'vitest'
import { corrida, FERRAMENTAS, rodarAssistente } from './assistente.js'
import { atenderChat } from './chatIA.js'

const json = (corpo: unknown, status = 200) => new Response(corpo == null ? null : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })
const ORG = '00000000-0000-0000-0000-0000000000aa'
const PROC = '00000000-0000-0000-0000-0000000000cc'
const EMP = '00000000-0000-0000-0000-0000000000ee'

/** Banco de mentira com o login do usuário: guarda o que foi gravado. */
function contaFalsa() {
  const gravados: { metodo: string; caminho: string; corpo?: unknown }[] = []
  const comoUsuario = vi.fn(async (caminho: string, o: { metodo?: string; corpo?: unknown } = {}) => {
    const metodo = o.metodo ?? 'GET'
    if (metodo !== 'GET') { gravados.push({ metodo, caminho, corpo: o.corpo }); return json(caminho.startsWith('prazos') ? [{ id: 'z1', titulo: 'Enviar proposta', data_hora: '2026-12-01T15:00:00.000Z' }] : caminho.startsWith('processos') && metodo === 'POST' ? [{ id: PROC, numero: '9/2026', objeto: 'Papel' }] : [], 201) }
    if (caminho.startsWith('processos?id=')) return json([{ id: PROC, empresa_id: EMP, numero: '90012/2026', objeto: 'Papel A4', orgao_nome: 'UFPR', etapa: 'disputa' }])
    if (caminho.startsWith('processos?')) return json([{ id: PROC, numero: '90012/2026', objeto: 'Papel A4', etapa: 'disputa' }])
    if (caminho.startsWith('empresas?')) return json([{ id: EMP, razao_social: 'Ana LTDA' }])
    return json([])
  })
  return { gravados, comoUsuario, ctx: { org: ORG, usuario: 'u1', comoUsuario, banco: vi.fn(async () => json([])) } }
}
const mensagens = [{ papel: 'usuario', texto: 'faça algo' }]

describe('assistente com ferramentas', () => {
  it('oportunidades devolvem número, portal, data, órgão e link reais do catálogo', async () => {
    const c = contaFalsa()
    const comoUsuario = vi.fn(async () => json({ totalRegistros: 1, data: [{ numeroControlePNCP: '12345678000199-1-000012/2026', numeroCompra: '90012', anoCompra: 2026, sequencialCompra: 12, objetoCompra: 'Papel A4', orgaoEntidade: { cnpj: '12345678000199', razaoSocial: 'Universidade' }, unidadeOrgao: { ufSigla: 'PR', municipioNome: 'Curitiba' }, linkSistemaOrigem: 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/x', valorTotalEstimado: 1000, dataEncerramentoProposta: '2026-12-01T12:00:00-03:00' }] }))
    const f = FERRAMENTAS.find((x) => x.nome === 'buscar_oportunidades')!
    const r = await f.executar({ termo: 'papel' }, { ...c.ctx, comoUsuario })
    expect(r.oportunidades[0]).toMatchObject({ numero: '90012/2026', portal: 'Compras.gov.br', orgao: 'Universidade', uf: 'PR', encerramento_propostas: '2026-12-01T12:00:00-03:00', abrir: '/app/oportunidades/12345678000199/2026/12' })
  })

  it('tem as ferramentas de ler, criar, alterar, arquivar e excluir; só arquivar/excluir pedem confirmação', () => {
    const nomes = FERRAMENTAS.map((f) => f.nome)
    for (const n of ['listar_processos', 'ver_processo', 'ler_edital', 'listar_prazos', 'listar_tarefas', 'listar_empresas', 'buscar_oportunidades', 'criar_processo', 'atualizar_processo', 'anotar_processo', 'criar_prazo', 'concluir_prazo', 'criar_tarefa', 'concluir_tarefa', 'abrir_tela', 'arquivar_processo', 'excluir_processo', 'excluir_prazo', 'excluir_tarefa']) expect(nomes).toContain(n)
    expect(FERRAMENTAS.filter((f) => f.confirmar).map((f) => f.nome).sort()).toEqual(['arquivar_processo', 'excluir_prazo', 'excluir_processo', 'excluir_tarefa'])
  })

  it('Gemini: chama listar_processos, recebe o resultado e responde', async () => {
    const conta = contaFalsa()
    let rodada = 0
    const f = vi.fn(async (_url: string, init?: RequestInit) => {
      rodada++
      if (rodada === 1) return json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'listar_processos', args: { busca: 'papel' } } }] } }] })
      const corpo = JSON.parse(String(init?.body))
      expect(corpo.contents.at(-1).parts[0].functionResponse.response.resultado.processos[0].numero).toBe('90012/2026')
      return json({ candidates: [{ content: { parts: [{ text: 'Você tem o Pregão 90012/2026 (Papel A4) em disputa.' }] } }] })
    })
    const r = await rodarAssistente({ propria: { provedor: 'google', modelo: 'gemini-2.5-flash', chave: 'AIza' + 'x'.repeat(35) }, sistema: 'S', mensagens, ctx: conta.ctx, fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.texto).toContain('90012/2026')
    expect(r.acoes).toEqual([{ ferramenta: 'listar_processos', ok: true }])
    expect(String(conta.comoUsuario.mock.calls[0][0])).toContain('objeto.ilike.*papel*')
  })

  it('tarefa criada tem link direto para abrir os detalhes, com ou sem processo', async () => {
    const conta = contaFalsa()
    const f = FERRAMENTAS.find((x) => x.nome === 'criar_tarefa')!
    const comoUsuario = vi.fn(async (p: string) => json(p.startsWith('processos?') ? [{ id: PROC }] : [{ id: 't1', titulo: 'Conferir edital' }]))
    for (const processo_id of [undefined, PROC]) {
      const r = await f.executar({ titulo: 'Conferir edital', processo_id }, { ...conta.ctx, comoUsuario })
      expect(r.abrir).toBe(processo_id ? `/app/processos/${PROC}?aba=tarefas&tarefa=t1` : '/app/tarefas?tarefa=t1')
    }
  })

  it('ChatGPT: cria um prazo no processo com o login do usuário', async () => {
    const conta = contaFalsa()
    let rodada = 0
    const f = vi.fn(async () => (++rodada === 1
      ? json({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'criar_prazo', arguments: JSON.stringify({ titulo: 'Enviar proposta', data_hora: '2026-12-01T12:00:00-03:00', tipo: 'proposta', processo_id: PROC }) } }] } }] })
      : json({ choices: [{ message: { content: 'Prazo criado para 01/12 às 12h.' } }] })))
    const r = await rodarAssistente({ propria: { provedor: 'openai', modelo: 'gpt-5', chave: 'sk-x' }, sistema: 'S', mensagens, ctx: conta.ctx, fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.texto).toBe('Prazo criado para 01/12 às 12h.')
    expect(conta.gravados[0]).toMatchObject({ metodo: 'POST', caminho: 'prazos', corpo: { org_id: ORG, processo_id: PROC, empresa_id: EMP, tipo: 'proposta', data_hora: '2026-12-01T15:00:00.000Z', origem: 'agente' } })
    expect(r.links).toEqual(['/app/prazos'])
  })

  it('Claude: excluir não executa; volta pedindo confirmação com a descrição', async () => {
    const conta = contaFalsa()
    const f = vi.fn(async () => json({ content: [{ type: 'text', text: 'Vou excluir o processo.' }, { type: 'tool_use', id: 't1', name: 'excluir_processo', input: { processo_id: PROC } }], stop_reason: 'tool_use' }))
    const r = await rodarAssistente({ propria: { provedor: 'anthropic', modelo: 'claude-opus-5-5', chave: 'sk-ant-x' }, sistema: 'S', mensagens, ctx: conta.ctx, fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.pendente).toMatchObject({ ferramenta: 'excluir_processo', args: { processo_id: PROC } })
    expect(r.pendente?.descricao).toContain('90012/2026')
    expect(conta.gravados).toHaveLength(0)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('abrir_tela navega; erro de ferramenta volta para a IA em vez de quebrar', async () => {
    const conta = contaFalsa()
    let rodada = 0
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      rodada++
      if (rodada === 1) return json({ choices: [{ message: { tool_calls: [{ id: 'a', function: { name: 'abrir_tela', arguments: '{"rota":"/app/prazos"}' } }, { id: 'b', function: { name: 'ver_processo', arguments: '{"processo_id":"inventado"}' } }] } }] })
      const msgs = JSON.parse(String(init?.body)).messages
      expect(msgs.at(-1).content).toContain('Processo inválido')
      return json({ choices: [{ message: { content: 'Abri a agenda.' } }] })
    })
    const r = await rodarAssistente({ propria: { provedor: 'openai', modelo: 'gpt-5', chave: 'sk-x' }, sistema: 'S', mensagens, ctx: conta.ctx, fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(r.abrir).toBe('/app/prazos')
    expect(r.acoes).toEqual([{ ferramenta: 'abrir_tela', ok: true }, { ferramenta: 'ver_processo', ok: false, erro: 'Processo inválido.' }])
  })

  it('a rota confirma e executa a exclusão só quando o usuário confirma', async () => {
    const conta = contaFalsa()
    const res = { status: vi.fn(() => res), json: vi.fn(() => res) }
    await atenderChat({ req: { method: 'POST', body: { acao: 'confirmar', ferramenta: 'excluir_processo', args: { processo_id: PROC } } }, res, org: ORG, usuario: 'u1', banco: conta.ctx.banco, comoUsuario: conta.comoUsuario, propria: { provedor: 'openai', modelo: 'gpt-5', chave: 'sk-x' } })
    expect(res.status).toHaveBeenCalledWith(200)
    expect(conta.gravados[0]).toMatchObject({ metodo: 'DELETE', caminho: `processos?id=eq.${PROC}&org_id=eq.${ORG}` })
    const res2 = { status: vi.fn(() => res2), json: vi.fn(() => res2) }
    await atenderChat({ req: { method: 'POST', body: { acao: 'confirmar', ferramenta: 'criar_processo', args: {} } }, res: res2, org: ORG, usuario: 'u1', banco: conta.ctx.banco, comoUsuario: conta.comoUsuario, propria: { provedor: 'openai', modelo: 'gpt-5', chave: 'sk-x' } })
    expect(res2.status).toHaveBeenCalledWith(400)
  })

  it('criar processo usa a única empresa da conta', async () => {
    const conta = contaFalsa()
    let rodada = 0
    const f = vi.fn(async () => (++rodada === 1
      ? json({ choices: [{ message: { tool_calls: [{ id: 'c', function: { name: 'criar_processo', arguments: '{"objeto":"Papel A4","numero":"9/2026"}' } }] } }] })
      : json({ choices: [{ message: { content: 'Processo criado.' } }] })))
    await rodarAssistente({ propria: { provedor: 'openai', modelo: 'gpt-5', chave: 'sk-x' }, sistema: 'S', mensagens, ctx: conta.ctx, fetcher: f as unknown as typeof fetch, pausa: 0 })
    expect(conta.gravados[0]).toMatchObject({ metodo: 'POST', caminho: 'processos', corpo: { org_id: ORG, empresa_id: EMP, objeto: 'Papel A4', numero: '9/2026' } })
  })
})

describe('corrida entre modelos', () => {
  const dorme = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
  it('aciona o próximo quando o primeiro demora e interrompe quem perdeu', async () => {
    let interrompido = false
    const r = await corrida({ modelos: ['lento', 'rapido'], prazo: 2000, reserva: 30 }, async (m: string, s: AbortSignal) => {
      if (m === 'rapido') return m
      s.addEventListener('abort', () => { interrompido = true })
      await dorme(500); return m
    })
    expect(r).toBe('rapido'); expect(interrompido).toBe(true)
  })
  it('repete os sobrecarregados, tira os sem cota e para na chave recusada ou no prazo', async () => {
    const usados: string[] = []
    const r = await corrida({ modelos: ['a', 'b'], prazo: 2000, pausa: 5 }, async (m: string) => {
      usados.push(m)
      if (m === 'a') throw Object.assign(new Error('cota'), { sobrecarga: true, cota: true })
      if (usados.length < 4) throw Object.assign(new Error('ocupado'), { sobrecarga: true })
      return m
    })
    expect(r).toBe('b'); expect(usados).toEqual(['a', 'b', 'b', 'b'].slice(0, usados.length)); expect(usados.length).toBe(4)
    await expect(corrida({ modelos: ['a', 'b'], prazo: 2000 }, async () => { throw Object.assign(new Error('x'), { recusada: true }) })).rejects.toMatchObject({ recusada: true })
    await expect(corrida({ modelos: ['a'], prazo: 30 }, () => dorme(300))).rejects.toMatchObject({ tempo: true })
  })
})
