import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it } from 'vitest'
import { ResumoDerrotas } from './DerrotasEmpresa'
import { mesesSeguidos, nomeMesCurto, taxaVitoria, textoPosicao, type DerrotasEmpresa } from '@/lib/derrotasEmpresa'

const base: DerrotasEmpresa = { cnpj: '11222333000181', de: '2025-01-01', ate: '2025-12-31', estado: 'identificadas',
  alcance: { de: '2022-01', ate: '2026-12', atualizadoEm: '2026-12-13T18:00:00Z', mesesRivais: 24 } }
const html = (d: DerrotasEmpresa) => renderToStaticMarkup(<StaticRouter location="/"><ResumoDerrotas dados={d} /></StaticRouter>)

describe('vitórias e derrotas', () => {
  it('mostra totais, rivais e derrotas com diferença de preço', () => {
    const h = html({ ...base,
      totais: { itens: 10, vitorias: 3, derrotas: 7, valorVencido: 2_500_000, valorConcorrentes: 900 },
      meses: [{ mes: '2025-05', itens: 4, vitorias: 1, derrotas: 3, valorVencido: 1, valorConcorrentes: 1 }, { mes: '2025-07', itens: 6, vitorias: 2, derrotas: 4, valorVencido: 1, valorConcorrentes: 1 }],
      rivais: [{ cnpj: '44555666000192', nome: 'Rival B', vezes: 4, valor: 1200 }, { cnpj: null, nome: 'Pessoa física', vezes: 1, valor: 10 }],
      derrotas: [{ dia: '2025-06-20', controle: '00394700000108-1-000447/2025', item: '3', descricao: 'Caneta azul', unidade: 'UN', quantidade: 10,
        valorProposta: 2.5, posicao: 2, vencedor: { cnpj: '44555666000192', nome: 'Rival B' }, valorVencedor: 2, uasg: '160001', diferenca: 25 },
      { dia: '2025-06-01', controle: 'x', item: '1', descricao: 'Lápis', unidade: '', quantidade: 5, valorProposta: 1, posicao: 0,
        vencedor: { cnpj: null, nome: 'Pessoa física' }, valorVencedor: 1.2, uasg: '1', diferenca: -16.7 }],
      derrotasGuardadas: 2 })
    expect(h).toContain('Itens disputados')
    expect(h).toContain('30%')
    expect(h).toContain('R$ 2,5 mi')
    expect(h).toContain('href="/app/analise-empresas/44555666000192"')
    expect(h).toContain('25% mais caro')
    expect(h).toContain('16,7% mais barato')
    expect(h).toContain('2º lugar')
    expect(h).toContain('Sem classificação')
    expect(h).toContain('https://www.pncp.gov.br/app/editais/00394700000108/2025/447')
    expect(h).toContain('jan/22 a dez/26')
  })
  it('estados sem dados', () => {
    expect(html({ ...base, estado: 'indisponivel', alcance: undefined })).toContain('sendo preparada')
    expect(html({ ...base, estado: 'sem_registros' })).toContain('Nenhuma proposta deste CNPJ nos itens homologados')
    expect(html({ ...base, estado: 'sem_registros_periodo' })).toContain('no período escolhido')
    const semLista = html({ ...base, totais: { itens: 1, vitorias: 0, derrotas: 1, valorVencido: 0, valorConcorrentes: 0 }, meses: [], rivais: [], derrotas: [], derrotasGuardadas: 15 })
    expect(semLista).toContain('as 15 derrotas mais recentes')
  })
  it('auxiliares', () => {
    expect(nomeMesCurto('2025-06')).toBe('jun/25')
    expect(taxaVitoria(0, 0)).toBeNull()
    expect(taxaVitoria(3, 1)).toBe(33.3)
    expect(textoPosicao(3)).toBe('3º lugar')
    expect(mesesSeguidos([{ mes: '2025-11', itens: 1, vitorias: 1, derrotas: 0, valorVencido: 0, valorConcorrentes: 0 },
      { mes: '2026-02', itens: 1, vitorias: 0, derrotas: 1, valorVencido: 0, valorConcorrentes: 0 }]).map((m) => m.mes))
      .toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
  })
})
