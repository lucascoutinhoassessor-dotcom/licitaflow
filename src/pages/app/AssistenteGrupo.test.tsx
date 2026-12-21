import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({
  acesso: vi.fn(),
  whatsapp: vi.fn(),
  consultas: vi.fn(),
  vinculo: vi.fn(),
}))
vi.mock('@/hooks/useAcessoCentral', () => ({ useAcessoCentral: f.acesso }))
vi.mock('@/lib/centralGate', () => ({ centralWhatsAppAtivo: f.whatsapp }))
vi.mock('./ConsultasCentral', () => ({ ConsultasCentral: f.consultas }))
vi.mock('./VinculoDmAssistente', () => ({ VinculoDmAssistente: f.vinculo }))
vi.mock('@/components/ui', () => ({ CabecalhoPagina: ({ titulo }: { titulo: string }) => <h1>{titulo}</h1> }))
import AssistenteGrupo from './AssistenteGrupo'

const conta = { user: { id: 'usuario-piloto' }, org: { id: 'org-piloto' }, empresa: { id: 'empresa-piloto', razao_social: 'Empresa de teste' } }
beforeEach(() => { vi.clearAllMocks(); f.whatsapp.mockReturnValue(false); f.consultas.mockReturnValue(<div>Área de consultas</div>) })

describe('acesso direto à rota da Central', () => {
  it('não monta consultas nem vínculo antes da verificação', () => {
    f.acesso.mockReturnValue({ ...conta, verificando: true, permitido: false })
    expect(renderToStaticMarkup(<AssistenteGrupo />)).toContain('Verificando acesso')
    expect(f.consultas).not.toHaveBeenCalled()
    expect(f.vinculo).not.toHaveBeenCalled()
  })
  it('não monta dados da empresa quando o servidor nega a conta', () => {
    f.acesso.mockReturnValue({ ...conta, verificando: false, permitido: false })
    expect(renderToStaticMarkup(<AssistenteGrupo />)).toContain('não está disponível')
    expect(f.consultas).not.toHaveBeenCalled()
    expect(f.vinculo).not.toHaveBeenCalled()
  })
  it('passa somente a empresa autorizada às consultas, sem ligar WhatsApp', () => {
    f.acesso.mockReturnValue({ ...conta, verificando: false, permitido: true })
    expect(renderToStaticMarkup(<AssistenteGrupo />)).toContain('Área de consultas')
    expect(f.consultas.mock.calls[0][0]).toMatchObject({ org: 'org-piloto', empresa: 'empresa-piloto' })
    expect(f.vinculo).not.toHaveBeenCalled()
  })
})
