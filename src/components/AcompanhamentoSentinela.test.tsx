import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AcompanhamentoSentinela, type Vigiado } from './AcompanhamentoSentinela'
import type { CanalChatSentinela } from '@/lib/sentinelaChatEstado'

vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => ({ org: { id: 'qa' } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }))

const processo: Vigiado = {
  processo_id: 'p1', objeto: 'Material fictício', numero: null, controle: 'simulado',
  verificado_em: null, situacao: null, encerramento: null, alterado_em: null,
}
function render(canal: CanalChatSentinela) {
  const client = new QueryClient()
  client.setQueryData(['sentinela-canais', 'qa'], { p1: canal })
  const html = renderToStaticMarkup(<StaticRouter location="/app/agentes/sentinela"><QueryClientProvider client={client}>
    <AcompanhamentoSentinela v={processo} />
  </QueryClientProvider></StaticRouter>)
  client.clear()
  return html
}

it('orienta acompanhar sem a sala aberta e aponta para os avisos', () => {
  const html = render({})
  expect(html).toContain('A sala do pregão não precisa ficar aberta')
  expect(html).toContain('href="/app/avisos"')
  expect(html).toContain('Sem leitura recente pelo programa')
})
it('não mascara uma fonte parcial com sinal do computador', () => {
  const horario = new Date().toISOString()
  const html = render({ publico: { estado: 'consultado', ultima_leitura: horario, parcial: true }, conector: { online: true, sinal_em: horario } })
  expect(html).toContain('Consulta pública parcial')
  expect(html).toContain('Programa com sinal')
  expect(html).toContain('O sinal do programa não confirma que o chat foi lido')
})
