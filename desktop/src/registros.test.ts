import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import registros from './registros.cjs'
import estrategias from './estrategias.cjs'
const pastas: string[] = []
const pasta = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'pav-registro-')); pastas.push(p); return p }
afterEach(() => { for (const p of pastas.splice(0)) fs.rmSync(p, { recursive: true, force: true }) })
describe('registro por conta', () => {
  const a = { org_id: 'org-a', user_id: 'usuario-a', computador_id: 'pc-a' }, b = { org_id: 'org-b', user_id: 'usuario-b', computador_id: 'pc-b' }
  it('preserva a origem, persiste imediatamente e confirma apenas o lote enviado', () => {
    const arquivo = path.join(pasta(), 'pendentes.json'), fila = registros.criarFilaRegistros(arquivo)
    expect(fila.adicionar({ impressao: 'sem-login' }, null)).toBe(false)
    fila.adicionar({ impressao: 'evento-a', texto: 'Erro A' }, a)
    const loteA = fila.lote(a)
    fila.adicionar({ impressao: 'evento-b', texto: 'Erro B' }, b)
    fila.adicionar({ impressao: 'evento-a2' }, a)
    expect(fila.lote(b)).toHaveLength(1)
    expect(fila.lote({ ...b, user_id: a.user_id })).toHaveLength(0)
    expect(registros.criarFilaRegistros(arquivo).lote(a)).toHaveLength(2)
    fila.confirmar(loteA)
    expect(fila.lote(a).map((r) => r.impressao)).toEqual(['evento-a2'])
    expect(fila.lote(b)[0]).toMatchObject(b)
    expect(registros.criarFilaRegistros(arquivo).lote(b)).toHaveLength(1)
  })
  it('não atribui registros antigos sem identidade à próxima conta', () => {
    const arquivo = path.join(pasta(), 'pendentes.json')
    fs.writeFileSync(arquivo, JSON.stringify([{ impressao: 'legado', texto: 'Origem desconhecida' }]))
    const fila = registros.criarFilaRegistros(arquivo)
    expect(fila.lote(a)).toEqual([])
    expect(fila.lote(b)).toEqual([])
  })
  it('separa ajustes e estratégias, para itens na troca e restaura apenas a conta correta', () => {
    const p = pasta(), e = estrategias.criarEstrategias(p)
    e.definirConta('a'); e.definirAjuste({ reacao_ms: 350, intervalo_ms: 4000 })
    e.mudar('comprasgov', 'compra', '1', { ligado: true, minimo: 5 })
    e.definirSimulacao(false)
    e.definirConta('b')
    expect(e.temAjuste).toBe(false)
    expect(e.simulacao).toBe(true)
    expect(e.de('comprasgov', 'compra', '1')).toMatchObject({ ligado: false, minimo: null, reacaoMs: 0 })
    e.definirAjuste({ reacao_ms: 700, intervalo_ms: 6000 })
    e.definirConta('a')
    expect(e.de('comprasgov', 'compra', '1')).toMatchObject({ ligado: false, minimo: 5, reacaoMs: 350, intervaloMs: 4000 })
    const reiniciado = estrategias.criarEstrategias(p); reiniciado.definirConta('a')
    expect(reiniciado.de('comprasgov', 'compra', '1')).toMatchObject({ ligado: false, minimo: 5, reacaoMs: 350 })
  })
})
