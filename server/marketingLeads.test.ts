import { describe, expect, it, vi } from 'vitest'
import { captarLead } from './marketingLeads'
import { limparProtecoes } from './protecao'

const formulario = { ativo: true, finalidade: 'Responder ao pedido de atendimento.', promocional: false,
  campos: [{ id: 'segmento', rotulo: 'Segmento', tipo: 'selecao', obrigatorio: true, opcoes: ['Informática'] }] }
const pedido = { campanha: 'informatica', email: ' Contato@empresa.test ', atendimento: true, promocional: true,
  respostas: { segmento: 'Informática', desconhecido: 'Descartar' },
  origem: { utm_source: 'instagram', utm_content: 'email@pessoal.test', gclid: 'privado' } }

function ambiente(pagina = { formulario }) {
  limparProtecoes()
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } }
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
  const chamar = vi.fn().mockResolvedValueOnce(pagina ? [{ conteudo: pagina }] : []).mockResolvedValueOnce(true)
  return { req, res, chamar }
}

describe('captação de campanha', () => {
  it('restringe respostas ao formulário publicado e não grava promoção sem uma opção habilitada', async () => {
    const { req, res, chamar } = ambiente()
    await captarLead(pedido, req, res, chamar)
    const [caminho, opcoes] = chamar.mock.calls[1]
    expect(caminho).toBe('/rest/v1/rpc/marketing_registrar_lead')
    expect(JSON.parse(opcoes.body)).toMatchObject({ p_campanha: 'informatica', p_email: 'contato@empresa.test',
      p_respostas: { segmento: { pergunta: 'Segmento', valor: 'Informática' } },
      p_origem: { utm_source: 'instagram' }, p_promocional: false })
    expect(JSON.parse(opcoes.body).p_respostas).not.toHaveProperty('desconhecido')
    expect(res.json).toHaveBeenCalledWith({ ok: true })
  })

  it('rejeita valor que não pertence à lista e não grava', async () => {
    const { req, res, chamar } = ambiente()
    await captarLead({ ...pedido, respostas: { segmento: 'inexistente' } }, req, res, chamar)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(chamar).toHaveBeenCalledTimes(1)
  })

  it('não aceita campanha indisponível', async () => {
    const { req, res, chamar } = ambiente(null)
    await captarLead(pedido, req, res, chamar)
    expect(res.status).toHaveBeenCalledWith(404)
    expect(chamar).toHaveBeenCalledTimes(1)
  })

  it('recusa captação antes do início e depois do encerramento', async () => {
    for (const janela of [{ publicar_em: '2099-01-01T00:00:00Z' }, { encerrar_em: '2000-01-01T00:00:00Z' }]) {
      const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } }
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
      const chamar = vi.fn().mockResolvedValueOnce([{ conteudo: { formulario }, ...janela }])
      await captarLead(pedido, req, res, chamar)
      expect(res.status).toHaveBeenCalledWith(404)
      expect(chamar).toHaveBeenCalledTimes(1)
    }
  })

  it('não grava submissão preenchida no campo anti-spam', async () => {
    const { req, res, chamar } = ambiente()
    await captarLead({ ...pedido, site: 'robô' }, req, res, chamar)
    expect(chamar).not.toHaveBeenCalled()
  })
})
