import { describe, expect, it, vi } from 'vitest'
import { checklistDaImportacao, partesControle, preencherProcesso, resumoPreenchimento, sessaoDaCompra } from './importarOportunidade'
import { sugestoesPadrao } from './tarefasModelo'
import { supabase } from './supabase'
import { dadosProcesso, dataPncp, dataPncpComoUtc, type CompraPNCP } from './pncp'

const compra: CompraPNCP = {
  numeroControlePNCP: '12345678000100-1-000123/2026', numeroCompra: '90010/2026', anoCompra: 2026, sequencialCompra: 123,
  objetoCompra: 'Notebooks', modalidadeId: 6, modalidadeNome: 'Pregão eletrônico',
  orgaoEntidade: { cnpj: '12345678000100', razaoSocial: 'Prefeitura' }, unidadeOrgao: { ufSigla: 'SP', municipioNome: 'São Paulo' },
  valorTotalEstimado: 1000, dataPublicacaoPncp: '2026-12-01T10:00:00-03:00',
  dataAberturaProposta: '2026-12-02T08:00:00-03:00', dataEncerramentoProposta: '2026-12-16T09:00:00-03:00',
}

describe('importar oportunidade', () => {
  it('a sessão é o fim do recebimento de propostas, não o início', () => {
    expect(sessaoDaCompra(compra)).toBe('2026-12-16T12:00:00.000Z')
    expect(dadosProcesso(compra, 'e').data_abertura).toBe('2026-12-16T12:00:00.000Z')
    expect(sessaoDaCompra({ dataAberturaProposta: '2026-12-02T08:00:00-03:00', dataEncerramentoProposta: null })).toBe('2026-12-02T11:00:00.000Z')
  })
  it('hora do PNCP sem fuso é de Brasília (09:00 não vira 06:00)', () => {
    expect(dataPncp('2026-12-07T09:00:00')).toBe('2026-12-07T12:00:00.000Z')
    expect(dataPncp('2026-12-07T09:00:00Z')).toBe('2026-12-07T09:00:00.000Z')
    expect(dataPncp(null)).toBeNull()
    expect(dataPncpComoUtc('2026-12-07T09:00:00')).toBe(Date.parse('2026-12-07T09:00:00Z'))
  })
  it('lê cnpj, ano e sequencial do controle PNCP', () => {
    expect(partesControle(compra.numeroControlePNCP)).toEqual({ cnpj: '12345678000100', ano: '2026', seq: '123' })
    expect(partesControle(null)).toBeNull()
  })
  it('sessão em 3 dias: tarefas de preparação atrasadas entram com a hora da sessão; prazo vencido não', () => {
    const agora = new Date('2026-12-04T20:00:00-03:00'), sessao = '2026-12-07T09:00:00-03:00'
    const { tarefas, prazos } = checklistDaImportacao(sugestoesPadrao(sessao, [], agora, 'pregao_eletronico'), sessao, agora)
    expect(tarefas.map((t) => t.titulo)).toContain('Ler o edital, o termo de referência e os anexos')
    expect(tarefas.find((t) => t.titulo.startsWith('Ler o edital'))?.quando).toBe(sessao)
    expect(prazos.map((p) => p.tipoPrazo)).toEqual(['sessao'])
  })
  it('sessão já passada: só o que ainda tem data à frente', () => {
    const agora = new Date('2026-12-09T12:00:00-03:00'), sessao = '2026-12-07T09:00:00-03:00'
    const { tarefas, prazos } = checklistDaImportacao(sugestoesPadrao(sessao, [], agora, 'pregao_eletronico'), sessao, agora)
    expect(tarefas.map((t) => t.titulo)).toEqual(['Conferir o resultado e decidir sobre recurso'])
    expect(prazos).toEqual([])
  })
  it('resume o que trouxe', () => {
    expect(resumoPreenchimento({ itens: 3, prazos: 1, tarefas: 0 })).toBe('Trouxe 3 itens, 1 prazo do edital.')
    expect(resumoPreenchimento({ itens: 0, prazos: 0, tarefas: 0 })).toMatch(/já tinha/)
  })
  it('compartilha o preenchimento em curso só para a mesma organização e processo e libera nova tentativa', async () => {
    const processo = { id: 'processo-teste', org_id: 'org-teste', empresa_id: 'empresa-teste', modalidade: 'pregao_eletronico' as const, data_abertura: compra.dataAberturaProposta }
    const erro = new Error('Falha simulada')
    let concluir!: (valor: { error: Error }) => void
    const resultado = new Promise<{ error: Error }>(resolve => { concluir = resolve })
    const from = vi.spyOn(supabase, 'from').mockReturnValue({ update: () => ({ eq: () => resultado }) } as never)
    try {
      const auto = preencherProcesso(processo, compra)
      const manual = preencherProcesso(processo, compra)
      const outraOrg = preencherProcesso({ ...processo, org_id: 'outra-org' }, compra)
      expect(auto).toBe(manual)
      expect(auto).not.toBe(outraOrg)
      expect(from).toHaveBeenCalledTimes(2)
      const rejeitou = Promise.allSettled([auto, manual, outraOrg])
      concluir({ error: erro })
      expect((await rejeitou).every(r => r.status === 'rejected')).toBe(true)
      await expect(preencherProcesso(processo, compra)).rejects.toThrow('Falha simulada')
      expect(from).toHaveBeenCalledTimes(3)
    } finally { from.mockRestore() }
  })
})
