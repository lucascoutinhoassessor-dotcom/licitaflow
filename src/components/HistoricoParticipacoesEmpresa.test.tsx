import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ResumoHistoricoParticipacoes } from './HistoricoParticipacoesEmpresa'
import type { HistoricoParticipacoes } from '@/lib/participacoesEmpresa'

vi.mock('@/lib/supabase',()=>({supabase:{}}))
const vazio: HistoricoParticipacoes = { cnpj:'35230250000100',de:'2024-01-01',ate:'2026-01-01',
  alcance:{de:'2024-01-02',ate:'2024-04-05'},meses:[],estado:'fora_cobertura',contagens:null }
const html=(dados:HistoricoParticipacoes)=>renderToStaticMarkup(<ResumoHistoricoParticipacoes dados={dados} onPeriodo={()=>{}} />)
describe('histórico empresarial na ficha',()=>{
  it('dá acesso ao período carregado sem induzir zero por ausência de cobertura',()=>{
    const f=html(vazio)
    expect(f).toContain('Ver período disponível')
    expect(f).toContain('02/01/2024 a 05/04/2024')
    expect(f).not.toMatch(/Compras identificadas|>0</)
  })
  it('só exibe números do recorte e explica a diferença para desclassificação',()=>{
    const f=html({...vazio,meses:[{mes:'2024-04',de:'2024-04-01',ate:'2024-04-05'}],estado:'identificadas',
      contagens:{compras:8,comprasMarcadasVencedor:0,itens:264,itensMarcadosVencedor:0,itensNaoMarcadosVencedor:264,itensConflitantes:0,semItem:0}})
    expect(f).toContain('Compras identificadas')
    expect(f).toContain('>264<')
    expect(f).toContain('01/04/2024 a 05/04/2024')
    expect(f).toContain('não indica derrota, desclassificação nem inabilitação')
    expect(f).not.toMatch(/Portal da Transparência|\.csv|\.pdf/)
  })
})
