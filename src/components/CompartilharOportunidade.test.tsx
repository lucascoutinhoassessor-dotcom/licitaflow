import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CompraPNCP } from '@/lib/pncp'
import { compartilharNoDispositivo, copiarLinkOportunidade, linksCompartilharOportunidade } from '@/lib/compartilharOportunidade'
import CompartilharOportunidade from './CompartilharOportunidade'

const compra = { orgaoEntidade: { cnpj: '08258295000102' }, anoCompra: 2026, sequencialCompra: 26,
  objetoCompra: 'Não compartilhe o objeto nem outro texto privado', org_id: 'privado' } as unknown as CompraPNCP
const interno = 'https://licitaforce.com.br/cliente/app/oportunidades/08258295000102/2026/26'
const publico = 'https://www.pncp.gov.br/app/editais/08258295000102/2026/26'

describe('compartilhamento de oportunidade', () => {
  it('gera endereços canônicos usando só os identificadores públicos, sem dados da tela', () => {
    expect(linksCompartilharOportunidade(compra, true)).toEqual({ licitaForce: interno, pncp: publico })
    expect(linksCompartilharOportunidade(compra, false)).toEqual({ licitaForce: interno, pncp: null })
  })
  it.each([
    { orgaoEntidade: { cnpj: '08258295000102?q=token' } },
    { anoCompra: '2026?token' },
    { sequencialCompra: '26#token' },
    { sequencialCompra: 0 },
  ])('não oferece link para identificadores inválidos %#', (dados) => {
    const alterada = { ...compra, ...dados } as CompraPNCP
    expect(linksCompartilharOportunidade(alterada, true)).toBeNull()
    expect(renderToStaticMarkup(<CompartilharOportunidade compra={alterada} />)).toBe('')
  })
  it('é um botão acessível que não envia nada antes do clique', () => {
    const html = renderToStaticMarkup(<CompartilharOportunidade compra={compra} />)
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Compartilhar')
    expect(html).not.toMatch(/https:\/\/|privado/)
  })
  it('abre o compartilhamento nativo com o endereço escolhido', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    expect(await compartilharNoDispositivo({ share }, interno)).toBe('enviado')
    expect(share).toHaveBeenCalledWith({ title: 'Oportunidade de licitação', url: interno })
  })
  it('distingue cancelamento de indisponibilidade, sem enviar ou copiar por engano', async () => {
    const share = vi.fn().mockRejectedValueOnce({ name: 'AbortError' }).mockRejectedValueOnce({ name: 'NotAllowedError' })
    expect(await compartilharNoDispositivo({ share }, publico)).toBe('cancelado')
    expect(await compartilharNoDispositivo({ share }, publico)).toBe('indisponivel')
    expect(await compartilharNoDispositivo({}, publico)).toBe('indisponivel')
    expect(await compartilharNoDispositivo({ share, canShare: () => false }, publico)).toBe('indisponivel')
    expect(share).toHaveBeenCalledTimes(2)
  })
  it('copia o link escolhido, sem reportar sucesso se a API estiver ausente/bloqueada', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error())
    const clipboard = { writeText } as unknown as Clipboard
    expect(await copiarLinkOportunidade({ clipboard }, publico)).toBe(true)
    expect(writeText).toHaveBeenCalledWith(publico)
    expect(await copiarLinkOportunidade({ clipboard }, interno)).toBe(false)
    expect(await copiarLinkOportunidade({}, interno)).toBe(false)
  })
})
