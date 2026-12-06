import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } } }))
import { _zerarAviso, avisarFaltaNoBanco, ehFaltaNoBanco, INTERVALO_AVISO_MS } from './faltaBanco'

beforeEach(() => { _zerarAviso(); vi.restoreAllMocks() })

describe('falta no banco', () => {
  it('reconhece tabela, função e coluna ausentes', () => {
    expect(ehFaltaNoBanco({ code: 'PGRST205', message: "Could not find the table 'public.oportunidade_anotacoes' in the schema cache" })).toBe(true)
    expect(ehFaltaNoBanco({ code: 'PGRST202', message: 'Could not find the function public.x' })).toBe(true)
    expect(ehFaltaNoBanco({ message: 'relation "public.y" does not exist' })).toBe(true)
    expect(ehFaltaNoBanco({ message: 'column processos.cotacao does not exist' })).toBe(true)
  })

  it('não confunde com sessão expirada, permissão ou rede', () => {
    expect(ehFaltaNoBanco({ message: 'session_id claim in JWT does not exist' })).toBe(false)
    expect(ehFaltaNoBanco({ code: '42501', message: 'new row violates row-level security policy' })).toBe(false)
    expect(ehFaltaNoBanco(new TypeError('Failed to fetch'))).toBe(false)
    expect(ehFaltaNoBanco(null)).toBe(false)
  })

  it('avisa o servidor uma vez a cada 10 minutos e consulta de novo quando ele corrige', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ corrigido: true }))
    const aoCorrigir = vi.fn()
    const falta = { code: 'PGRST205', message: "Could not find the table 'public.t'" }
    expect(await avisarFaltaNoBanco(falta, aoCorrigir, 1_000)).toBe(true)
    expect(aoCorrigir).toHaveBeenCalledOnce()
    const [url, init] = f.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/usuarios')
    expect(JSON.parse(String(init.body))).toMatchObject({ acao: 'saude_falta' })
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(await avisarFaltaNoBanco(falta, aoCorrigir, 2_000)).toBe(false)
    expect(f).toHaveBeenCalledOnce()
    expect(await avisarFaltaNoBanco(falta, aoCorrigir, 1_000 + INTERVALO_AVISO_MS)).toBe(true)
  })

  it('erro comum não chama o servidor', async () => {
    const f = vi.spyOn(globalThis, 'fetch')
    expect(await avisarFaltaNoBanco(new Error('qualquer'))).toBe(false)
    expect(f).not.toHaveBeenCalled()
  })
})
