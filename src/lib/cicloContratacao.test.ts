import { describe, expect, it } from 'vitest'
import { AVISO_PROPOSTAS_FUTURAS, classificarContratacao } from './cicloContratacao'

// Datas do PNCP chegam em horário de Brasília sem fuso.
const agora = new Date('2026-12-19T13:00:00-03:00')

describe('ciclo de vida da contratação', () => {
  it('Pregão 9/2026 UASG 250031 (registro oficial de 19/12/2026): recebendo propostas, sem captura nem concorrentes', () => {
    const c = classificarContratacao({
      situacaoId: 1, situacaoNome: 'Divulgada no PNCP', existeResultado: false,
      abertura: '2026-12-11T10:00:00', encerramento: '2026-12-28T10:00:00',
      itens: [{ situacao: 'Em andamento', temResultado: false }, { situacao: 'Em andamento', temResultado: false }], agora,
    })
    expect(c.fase).toBe('recebendo-propostas')
    expect(c.permiteCapturaPropostas).toBe(false)
    expect(c.concorrentesPublicos).toBe(false)
    expect(c.aceitaPropostas).toBe(true)
    expect(c.aviso).toBe(AVISO_PROPOSTAS_FUTURAS)
  })

  it('futura: abertura das propostas ainda não chegou', () => {
    const c = classificarContratacao({ situacaoId: 1, abertura: '2026-12-22T08:00:00', encerramento: '2027-01-08T10:00:00', agora })
    expect(c.fase).toBe('futura')
    expect(c.permiteCapturaPropostas).toBe(false)
  })

  it('não confunde a abertura (início das propostas) com a sessão: abertura passada e prazo aberto não liberam captura', () => {
    const c = classificarContratacao({ abertura: '2026-12-01T08:00:00', encerramento: '2026-12-19T14:00:00', agora })
    expect(c.fase).toBe('recebendo-propostas')
    expect(c.permiteCapturaPropostas).toBe(false)
  })

  it('usa o fuso de Brasília: 13h de Brasília ainda não passou das 14h; 16h UTC já passou das 12h de Brasília', () => {
    expect(classificarContratacao({ encerramento: '2026-12-19T14:00:00', agora }).fase).toBe('recebendo-propostas')
    expect(classificarContratacao({ encerramento: '2026-12-19T12:00:00', agora: new Date('2026-12-19T16:00:00Z') }).fase).toBe('em-andamento')
  })

  it('em andamento: prazo encerrado sem resultado libera concorrentes e captura', () => {
    const c = classificarContratacao({ situacaoId: 1, encerramento: '2026-12-18T10:00:00', itens: [{ situacao: 'Em andamento' }], agora })
    expect(c.fase).toBe('em-andamento')
    expect(c.permiteCapturaPropostas).toBe(true)
    expect(c.concorrentesPublicos).toBe(true)
    expect(c.aviso).toBeNull()
  })

  it('com resultado: item homologado ou com resultado', () => {
    expect(classificarContratacao({ encerramento: '2026-10-01T10:00:00', itens: [{ situacao: 'Homologado', temResultado: true }], agora }).fase).toBe('com-resultado')
    expect(classificarContratacao({ encerramento: '2026-10-01T10:00:00', existeResultado: true, agora }).permiteCapturaPropostas).toBe(true)
    // Compras.gov.br (página da compra federal): situação textual
    expect(classificarContratacao({ situacaoNome: 'Homologada', encerramento: '2026-10-01T10:00:00', agora }).fase).toBe('com-resultado')
  })

  it('suspensa: antes do prazo não há concorrentes; depois do prazo as propostas já divulgadas seguem públicas', () => {
    const antes = classificarContratacao({ situacaoId: 4, encerramento: '2026-12-28T10:00:00', agora })
    expect(antes.fase).toBe('suspensa')
    expect(antes.permiteCapturaPropostas).toBe(false)
    expect(antes.concorrentesPublicos).toBe(false)
    expect(antes.aceitaPropostas).toBe(false)
    const depois = classificarContratacao({ situacaoId: 4, encerramento: '2026-12-10T10:00:00', agora })
    expect(depois.concorrentesPublicos).toBe(true)
    expect(depois.permiteCapturaPropostas).toBe(true)
  })

  it('cancelada (revogada/anulada) prevalece sobre as datas', () => {
    expect(classificarContratacao({ situacaoId: 2, encerramento: '2026-12-28T10:00:00', agora }).fase).toBe('cancelada')
    expect(classificarContratacao({ situacaoId: 3, encerramento: '2026-12-28T10:00:00', agora }).permiteCapturaPropostas).toBe(false)
    expect(classificarContratacao({ situacaoNome: 'Anulada', encerramento: '2026-10-22T11:00:00', agora }).fase).toBe('cancelada')
  })

  it('deserta e fracassada pelos itens; deserta nunca pede captura', () => {
    const d = classificarContratacao({ encerramento: '2026-12-01T10:00:00', itens: [{ situacao: 'Deserto' }, { situacao: 'Deserto' }], agora })
    expect(d.fase).toBe('deserta')
    expect(d.permiteCapturaPropostas).toBe(false)
    expect(d.concorrentesPublicos).toBe(false)
    const f = classificarContratacao({ encerramento: '2026-12-01T10:00:00', itens: [{ situacao: 'Fracassado' }, { situacao: 'Deserto' }], agora })
    expect(f.fase).toBe('fracassada')
    expect(f.concorrentesPublicos).toBe(true)
  })

  it('itens mistos (um em andamento) não tornam a compra deserta', () => {
    expect(classificarContratacao({ encerramento: '2026-12-01T10:00:00', itens: [{ situacao: 'Deserto' }, { situacao: 'Em andamento' }], agora }).fase).toBe('em-andamento')
  })

  it('sem datas nem situação: não confirmada e sem captura', () => {
    const c = classificarContratacao({ agora })
    expect(c.fase).toBe('nao-confirmada')
    expect(c.permiteCapturaPropostas).toBe(false)
    expect(classificarContratacao({ encerramento: 'data inválida', agora }).fase).toBe('nao-confirmada')
  })

  it('divergência entre resultado e prazo aberto é sinalizada, sem esconder o resultado publicado', () => {
    const c = classificarContratacao({ encerramento: '2026-12-28T10:00:00', itens: [{ situacao: 'Homologado', temResultado: true }], agora })
    expect(c.fase).toBe('com-resultado')
    expect(c.divergencia).toMatch(/reabertura|retifica/)
    expect(c.permiteCapturaPropostas).toBe(false)
  })
})
