import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const fonte = readFileSync(new URL('./painel.js', import.meta.url), 'utf8')
const extrair = (inicio: string, fim: string) => fonte.slice(fonte.indexOf(inicio), fonte.indexOf(fim, fonte.indexOf(inicio)))

function criar(eleito: { id: string, tipo: string, nome: string } | null, sessao = 'ok') {
  const st = { org: { id: 'org' }, aparelhoId: 'cel', vigia: null, leituraFalhou: true, loginRecusado: false, logadoAntes: false, erro: '' }
  const lerCompras = vi.fn(async () => undefined)
  const manterSessao = vi.fn(async () => sessao)
  const acompanhar = runInNewContext(extrair('async function acompanhar(', 'const ciclo = ') + '\nacompanhar', {
    st, lerCompras, manterSessao, mudarStatus: vi.fn(), sessaoCaiu: vi.fn(), repassarAvisos: async () => undefined,
    nativo: { vigiaLigado: () => true },
    sb: { rpc: async () => ({ data: { eleito }, error: null }) },
  }) as (c: { orgId: string, logado: boolean }) => Promise<void>
  return { st, acompanhar, lerCompras, manterSessao }
}

describe('celular de reserva', () => {
  it('apaga a falha antiga para voltar a aparecer logado enquanto o computador vigia', async () => {
    const x = criar({ id: 'pc', tipo: 'computador', nome: 'PC' })
    await x.acompanhar({ orgId: 'org', logado: true })
    expect(x.lerCompras).not.toHaveBeenCalled()
    expect(x.st.leituraFalhou).toBe(false)
    expect(x.manterSessao).toHaveBeenCalledTimes(1) // de reserva, a sessão do portal continua sendo renovada
  })

  it('renovação recusada pelo portal: não tenta ler com a sessão encerrada', async () => {
    const x = criar(null, 'recusada')
    await x.acompanhar({ orgId: 'org', logado: true })
    expect(x.lerCompras).not.toHaveBeenCalled()
  })

  it('sem ninguém eleito, lê e mantém a falha até uma leitura confirmar', async () => {
    const x = criar(null)
    await x.acompanhar({ orgId: 'org', logado: true })
    expect(x.lerCompras).toHaveBeenCalledTimes(1)
    expect(x.st.leituraFalhou).toBe(true)
  })
})
