import { PassThrough } from 'node:stream'
import { renderToPipeableStream } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it, vi } from 'vitest'
import Planilhas from './Planilhas'

const cfg = vi.hoisted(() => ({ estados: {} as Record<string, string>, semSessao: false }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => {
  const org = { id: 'org-1', plano: 'premium', suspensa: false, papel: 'owner' }
  return { org, organizacoes: [org], carregando: false, empresa: { id: 'e', razao_social: 'Empresa Exemplo' } }
} }))
vi.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: cfg.semSessao ? null : { user: { id: 'u1' } }, carregando: false, recuperandoSenha: false }) }))
vi.mock('@/hooks/useModulos', () => ({ useModulos: () => ({ estados: cfg.estados, carregando: false }) }))
vi.mock('@/hooks/useDados', () => ({ useLista: () => ({ data: [], isLoading: false }) }))
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: [], isLoading: false }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {}, mensagemErro: String }))
vi.mock('@/components/PlanilhasEngenharia', () => ({ default: () => <div>Planilhas de serviços e engenharia</div> }))

function render() {
  return new Promise<string>((resolve, reject) => {
    const output = new PassThrough()
    let html = ''
    output.on('data', (c) => { html += c.toString() })
    output.on('end', () => resolve(html))
    const stream = renderToPipeableStream(<StaticRouter location="/app/planilhas"><Planilhas /></StaticRouter>, { onAllReady() { stream.pipe(output) }, onError: reject })
  })
}

describe('tela Planilhas', () => {
  it('mostra a curva ABC e as planilhas de engenharia quando o master libera', async () => {
    cfg.estados = { planilhas: 'liberado', 'recurso-planilhas-engenharia': 'liberado' }
    const html = await render()
    expect(html).toContain('Planilhas')
    expect(html).toContain('curva ABC')
    expect(html).toContain('Planilhas de serviços e engenharia')
  })
  it('em breve mostra só o aviso', async () => {
    cfg.estados = { planilhas: 'liberado', 'recurso-planilhas-engenharia': 'em_breve' }
    const html = await render()
    expect(html).toContain('Em breve')
    expect(html).not.toContain('Planilhas de serviços e engenharia')
  })
  it('oculto ou sem sessão não mostra as planilhas de engenharia', async () => {
    cfg.estados = { planilhas: 'liberado', 'recurso-planilhas-engenharia': 'oculto' }
    expect(await render()).not.toContain('engenharia')
    cfg.estados = { planilhas: 'liberado', 'recurso-planilhas-engenharia': 'liberado' }
    cfg.semSessao = true
    expect(await render()).not.toContain('Planilhas de serviços e engenharia')
  })
})
