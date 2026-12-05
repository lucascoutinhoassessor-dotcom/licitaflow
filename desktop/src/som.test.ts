import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import som from './som.cjs'

const resposta = (status: number, tipo: string, bytes: number) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: () => tipo },
  arrayBuffer: async () => new Uint8Array(bytes).fill(7).buffer,
})

describe('som do aviso', () => {
  it('usa o áudio do master, guarda a cópia e volta ao padrão quando ele some', async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'som-'))
    const aoMudar = vi.fn()
    const buscar = vi.fn(async () => resposta(200, 'audio/mpeg', 10))
    const s = som.criarSom({ supabaseUrl: 'https://x.supabase.co', pasta, aoMudar, buscar })
    expect(s.atual).toBeNull()
    await s.atualizar()
    expect(s.atual).toMatch(/^data:audio\/mpeg;base64,/)
    expect(buscar.mock.calls[0][0]).toMatch(/^https:\/\/x\.supabase\.co\/storage\/v1\/object\/public\/site\/sons\/aviso\?v=\d+$/)
    expect(aoMudar).toHaveBeenCalledTimes(1)
    await s.atualizar() // mesmo áudio: não avisa de novo
    expect(aoMudar).toHaveBeenCalledTimes(1)
    // Outra abertura do programa já começa com a cópia guardada.
    expect(som.criarSom({ supabaseUrl: null, pasta, buscar }).atual).toBe(s.atual)
    buscar.mockImplementation(async () => resposta(400, 'application/json', 10))
    await s.atualizar()
    expect(s.atual).toBeNull()
  })

  it('sem internet ou arquivo que não é áudio: mantém o que tinha', async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'som-'))
    const buscar = vi.fn(async () => resposta(200, 'audio/mpeg', 10))
    const s = som.criarSom({ supabaseUrl: 'https://x.supabase.co', pasta, buscar })
    await s.atualizar()
    const antes = s.atual
    buscar.mockImplementation(async () => { throw new Error('offline') })
    await s.atualizar()
    buscar.mockImplementation(async () => resposta(200, 'text/html', 10))
    await s.atualizar()
    buscar.mockImplementation(async () => resposta(500, 'application/json', 10))
    await s.atualizar()
    expect(s.atual).toBe(antes)
  })
})
