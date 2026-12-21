import { describe, expect, it, vi } from 'vitest'
import { criarCachePerfilHoje } from './resumo-hoje-perfil-cache.js'

const chave = { base:'teste', usuario:'A', org:'X', dia:'2026-12-21',
  recorte:{ mods:[6], portais:['pncp'], excluirOrgaoCaixa:true }, termos:'papel' }
const zero = { data:chave.dia, compativeis:0, limitado:false, consultadoEm:'2026-12-21T16:00:00Z' }

describe('cache privado do perfil de hoje', () => {
  it('deduplica leituras simultâneas, preserva zero e mantém o horário real', async () => {
    const cache = criarCachePerfilHoje()
    let liberar: (v:typeof zero) => void = () => {}
    const ler = vi.fn(() => new Promise<typeof zero>(resolve => { liberar = resolve }))
    const fila = Array.from({length:8}, () => cache(chave, ler))
    await Promise.resolve()
    expect(ler).toHaveBeenCalledTimes(1)
    liberar(zero)
    expect(await Promise.all(fila)).toEqual(Array(8).fill(zero))
    expect(await cache(chave, ler)).toEqual(zero)
    expect(ler).toHaveBeenCalledTimes(1)
  })

  it('compartilha apenas a falha concorrente e tenta de novo imediatamente', async () => {
    const cache = criarCachePerfilHoje()
    const ler = vi.fn<() => Promise<typeof zero | null>>().mockResolvedValueOnce(null).mockResolvedValue(zero)
    expect(await Promise.all([cache(chave, ler), cache(chave, ler)])).toEqual([null,null])
    expect(ler).toHaveBeenCalledTimes(1)
    expect(await cache(chave, ler)).toEqual(zero)
    expect(ler).toHaveBeenCalledTimes(2)
  })

  it('não compartilha contagem nem falha concorrente entre dia, sessão de usuário, empresa, escopo, termos ou base', async () => {
    const cache = criarCachePerfilHoje()
    const outraChave = [
      {dia:'2026-12-22'}, {usuario:'B'}, {org:'Y'}, {org:null}, {termos:'caneta'}, {base:'segunda'},
      {recorte:{...chave.recorte,mods:[-1]}}, {recorte:{...chave.recorte,portais:['outros']}},
      {recorte:{...chave.recorte,excluirOrgaoCaixa:false}},
    ]
    let falhar: (valor:null) => void = () => {}
    const original = cache(chave, () => new Promise<null>(resolve => { falhar = resolve }))
    for (const mudanca of outraChave) {
      const k = {...chave,...mudanca}
      const resultado = {...zero,data:k.dia,compativeis:2}
      const ler = vi.fn(async () => resultado)
      expect(await cache(k, ler)).toEqual(resultado)
      expect(ler).toHaveBeenCalledTimes(1)
    }
    falhar(null)
    expect(await original).toBeNull()
    expect(await cache(chave, async () => zero)).toEqual(zero)
  })
})
