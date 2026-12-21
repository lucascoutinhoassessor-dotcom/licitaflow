import { expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StaticRouter } from 'react-router-dom/server'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }))
const { CentralAssistentesWhatsapp } = await import('./CentralAssistentesWhatsapp')

it('insere a Central no Master, exige seleção explícita da empresa e não anuncia operação', () => {
  const client = new QueryClient()
  client.setQueryData(['master-central-empresas'], [{ id: 'a', org_id: '1', nome: 'Empresa A' }])
  const html = renderToStaticMarkup(<StaticRouter location="/master/ias-agentes"><QueryClientProvider client={client}><CentralAssistentesWhatsapp /></QueryClientProvider></StaticRouter>)
  expect(html).toContain('Central de Assistentes')
  expect(html).toContain('Empresa A')
  expect(html).toContain('Selecione uma empresa')
  expect(html).not.toContain('Salvar configuração')
  expect(html).not.toContain('Conectado')
  expect(html).toContain('href="/master/whatsapp#central-por-grupo"')
  client.clear()
})

const { MatrizFerramentas } = await import('./CentralAssistentesWhatsapp')
const { disponibilidadeFerramenta } = await import('@/lib/centralAssistentes')
const base = {
  id: '1', org_id: 'org', empresa_id: 'empresa', nome: 'Assistente', status: 'ativo' as const,
  personalidade: null, instrucoes: null, limite_diario: 15, ferramentas: ['oportunidades' as const, 'notificacao_proativa' as const],
  proativas: false, versao: 5, runtime_versao: 5,
}

it('não infere disponibilidade pela versão, por ter configurado ferramenta ou por estar ativo', () => {
  const html = renderToStaticMarkup(<MatrizFerramentas assistente={base} />)
  expect(html).toContain('Leitura')
  expect(html).toContain('Sugestão')
  expect(html).toContain('Execução')
  expect(html).toContain('Indisponível: sem confirmação')
  expect(html).not.toContain('>Confirmada<')
})

it('confirma apenas modo explicitamente retornado e respeita pausa e ausência de permissão', () => {
  const a = { ...base, catalogo_execucao: { oportunidades: { leitura: true, execucao: false },
    processos: { leitura: true }, notificacao_proativa: { execucao: true } } }
  expect(disponibilidadeFerramenta(a, 'oportunidades', 'leitura')).toBe('confirmada')
  expect(disponibilidadeFerramenta(a, 'oportunidades', 'sugestao')).toBe('nao_confirmada')
  expect(disponibilidadeFerramenta(a, 'oportunidades', 'execucao')).toBe('indisponivel')
  expect(disponibilidadeFerramenta(a, 'processos', 'leitura')).toBe('bloqueada')
  expect(disponibilidadeFerramenta({ ...a, status: 'pausado' }, 'oportunidades', 'leitura')).toBe('bloqueada')
  expect(disponibilidadeFerramenta(a, 'notificacao_proativa', 'execucao')).toBe('bloqueada')
  const html = renderToStaticMarkup(<MatrizFerramentas assistente={a} />)
  expect(html).toContain('Indisponível no backend')
  expect(html).toContain('Bloqueada na configuração')
  expect(html.match(/>Confirmada</g)).toHaveLength(1)
})

const { MonitoramentoAssistente } = await import('./CentralAssistentesWhatsapp')
it('não confunde autorização/processo/conectividade/aceite com entrega e não inventa janela ou versão', () => {
  const carimbo = { observado_em: new Date(Date.now() - 1000).toISOString(), expira_em: new Date(Date.now() + 30000).toISOString() }
  const html = renderToStaticMarkup(<MonitoramentoAssistente monitoramento={{
    processo: { ...carimbo, estado: 'ok' },
    envio: { ...carimbo, estado: 'ok' },
    processamento: { ...carimbo, estado: 'falha' },
    whatsapp: { ...carimbo, estado: 'falha', motivo: 'sessao_desconectada' },
    conectividade: { ...carimbo, estado: 'falha', motivo: 'SEGREDO-FIXTURE' },
    versao: { ...carimbo, valor: 'ponte-0.1.0' },
  }} />)
  expect(html).toContain('Entrega ao solicitante')
  expect(html.match(/>Confirmado</g)).toHaveLength(1)
  expect(html.match(/>Registrado</g)).toHaveLength(1)
  expect(html).toContain('Registros das últimas 24 horas')
  expect(html).toContain('Resultado do último processamento')
  expect(html.match(/>Falha registrada</g)).toHaveLength(1)
  expect(html.match(/>Desconhecido</g)).toHaveLength(7)
  expect(html).toContain('Sessão desconectada')
  expect(html).not.toContain('SEGREDO-FIXTURE')
  expect(html).toContain('ponte-0.1.0')
  expect(html).toContain('Versão observada do assistente')
  expect(html.match(/>Desconhecida</g)).toHaveLength(3)
})
