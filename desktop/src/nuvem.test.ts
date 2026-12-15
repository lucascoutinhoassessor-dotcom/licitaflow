import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)

function preparar() {
  let falharSessoes = false, falharUsuario = false
  const sessao = { id: 's1', portal: 'comprasgov', chave: 'compra', org_id: 'o1', situacao: 'vigia' }
  const cadeia = (resposta) => {
    const q = { then: (ok, erro) => Promise.resolve(resposta()).then(ok, erro) }
    for (const k of ['select', 'eq', 'neq', 'order', 'limit', 'upsert', 'single', 'in', 'update', 'abortSignal']) q[k] = () => q
    return q
  }
  const sb = {
    auth: { getSession: async () => falharUsuario ? { data: { session: null }, error: { message: 'upstream request timeout' } } : { data: { session: { user: { id: 'u1', email: 'teste@example.test' } } } } },
    rpc: () => cadeia(() => ({ data: { 'pregao-ao-vivo': 'liberado' } })),
    from: (tabela) => cadeia(() => tabela === 'memberships' ? { data: [{ org_id: 'o1', organizations: { nome: 'Teste' } }] }
      : tabela === 'empresas' ? { data: [] }
      : tabela === 'pav_computadores' ? { data: { id: 'pc1' } }
      : falharSessoes ? { data: null, error: { message: 'upstream request timeout' } } : { data: [sessao] }),
  }
  const criarCliente = vi.fn(() => sb)
  const mocks = {
    'node:fs': { readFileSync: () => { throw new Error('sem arquivo') } },
    'node:path': require('node:path'),
    '@supabase/supabase-js': { createClient: criarCliente },
    './registros.cjs': { criarFilaRegistros: () => ({}) },
    './liberacaoPortais.cjs': require('./liberacaoPortais.cjs'),
    './conexao.cjs': require('./conexao.cjs'),
  }
  const mod = { exports: {} as any }
  runInNewContext(readFileSync(new URL('./nuvem.cjs', import.meta.url), 'utf8'), {
    module: mod, require: (nome) => mocks[nome], globalThis, AbortSignal,
  })
  const nuvem = mod.exports.criarNuvem({ config: { supabaseUrl: 'https://db.example', supabaseAnonKey: 'publica' }, arquivoSessao: '/teste/sessao', safeStorage: {}, nomeComputador: 'Teste', versao: '0.0.0' })
  return { nuvem, criarCliente, falharSessoes: () => { falharSessoes = true }, falharUsuario: () => { falharUsuario = true } }
}

it('preserva sessões conhecidas durante falha da API e usa transporte com limite', async () => {
  const t = preparar()
  expect(t.criarCliente.mock.calls[0][2].global.fetch).toBeTypeOf('function')
  await t.nuvem.prepararConta()
  expect(t.nuvem.sessoes).toHaveLength(1)
  t.falharSessoes()
  await expect(t.nuvem.carregarSessoes()).rejects.toThrow('servidor do LicitaForce')
  expect(t.nuvem.sessoes).toHaveLength(1)
})

it('uma falha de renovação é comunicada sem interpretar a conta como deslogada', async () => {
  const t = preparar()
  await t.nuvem.prepararConta()
  t.falharUsuario()
  await expect(t.nuvem.usuario()).rejects.toThrow('servidor do LicitaForce')
  expect(t.nuvem.org.id).toBe('o1')
})
