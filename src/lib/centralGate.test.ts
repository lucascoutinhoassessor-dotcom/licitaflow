import { afterEach, describe, expect, it, vi } from 'vitest'
import { centralChatAtivo, centralConsultasInternasAtivas, centralPainelAtivo, centralWhatsAppAtivo } from './centralGate'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
function host(hostname: string) { vi.stubGlobal('window', { location: { hostname } }) }

describe('controles da Central', () => {
  it('separa consultas internas dos canais externos no domínio oficial', () => {
    host('licitaforce.com.br')
    vi.stubEnv('VITE_LF_CENTRAL_PAINEL_ATIVO', '')
    vi.stubEnv('VITE_LF_CENTRAL_CONSULTAS_ATIVAS', '')
    vi.stubEnv('VITE_LF_CENTRAL_CHAT_ATIVO', '')
    vi.stubEnv('VITE_LF_CENTRAL_WHATSAPP_ATIVO', '')
    expect(centralConsultasInternasAtivas()).toBe(true)
    expect([centralPainelAtivo(), centralChatAtivo(), centralWhatsAppAtivo()]).toEqual([false, false, false])
  })
  it('não abre consultas ou canais em localhost, prévia ou domínio semelhante', () => {
    vi.stubEnv('VITE_LF_CENTRAL_PAINEL_ATIVO', '1')
    vi.stubEnv('VITE_LF_CENTRAL_CHAT_ATIVO', '1')
    vi.stubEnv('VITE_LF_CENTRAL_WHATSAPP_ATIVO', '1')
    for (const nome of ['localhost', 'licitaforce-app.vercel.app', 'licitaforce.com.br.exemplo.invalid']) {
      host(nome)
      expect([centralConsultasInternasAtivas(), centralChatAtivo(), centralWhatsAppAtivo()]).toEqual([false, false, false])
    }
  })
  it('mantém um desligamento das consultas sem ativar chat ou WhatsApp', () => {
    host('licitaforce.com.br')
    vi.stubEnv('VITE_LF_CENTRAL_CONSULTAS_ATIVAS', '0')
    expect(centralConsultasInternasAtivas()).toBe(false)
  })
})
