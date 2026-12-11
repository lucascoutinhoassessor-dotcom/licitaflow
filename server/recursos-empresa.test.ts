import { describe, expect, it, vi } from 'vitest'
import { recursoEmpresaLiberado } from './recursos-empresa.js'
const id = 'recurso-analise-participacoes-empresa'
const base = { base: 'https://supabase.example', anon: 'anon', token: 'Bearer token-do-usuario', org: '11111111-2222-4333-8444-111111111111', recurso: id }
const ok = { 'analise-empresas': 'liberado', [id]: 'liberado' }
describe('autoriza serviço de análise apenas para a organização liberada', () => {
  it('encaminha o token do usuário e a organização exata para validar filiação', async () => {
    const fetcher = vi.fn(async () => Response.json(ok))
    expect(await recursoEmpresaLiberado({ ...base, fetcher })).toBe(true)
    expect(fetcher).toHaveBeenCalledWith(base.base + '/rest/v1/rpc/modulos_da_org', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ p_org: base.org }),
      headers: expect.objectContaining({ Authorization: base.token, apikey: base.anon }),
    }))
  })
  it('falha fechado quando a filiação, o módulo ou o recurso específico não foi confirmado', async () => {
    for (const fetcher of [
      vi.fn(async () => Response.json(ok, {status:403})),
      vi.fn(async () => Response.json({})),
      vi.fn(async () => Response.json({ [id]: 'liberado', 'analise-empresas': 'oculto' })),
      vi.fn(async () => Response.json({ [id]: 'em_breve', 'analise-empresas': 'liberado' })),
      vi.fn(async () => Response.json({ 'analise-empresas': 'liberado' })),
      vi.fn(async () => { throw new Error('offline') }),
    ]) expect(await recursoEmpresaLiberado({ ...base, fetcher })).toBe(false)
  })
  it('não envia requisições sem UUID, token ou recurso reconhecido', async () => {
    const fetcher = vi.fn(async () => Response.json(ok))
    for (const dados of [{ org: '' }, { token: 'token' }, { recurso: 'outro' }]) {
      expect(await recursoEmpresaLiberado({ ...base, ...dados, fetcher })).toBe(false)
    }
    expect(fetcher).not.toHaveBeenCalled()
  })
})
