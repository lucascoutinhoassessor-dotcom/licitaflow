import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ResumoHomologacoesBuscaDados } from './ResumoBuscaEmpresa'

vi.mock('@/lib/supabase',()=>({supabase:{}}))
const base={cnpj:'55699379000161',de:'2025-12-10',ate:'2026-12-10',uf:'',
  compras:20,itens:36,itensComValor:36,valor:120670.69,incompleto:false}

describe('não confunde homologação com contratos',()=>{
  it('exibe o resultado anual conferido sem chamar de contratos',()=>{
    const h=renderToStaticMarkup(<ResumoHomologacoesBuscaDados dados={base} />)
    expect(h).toContain('Compras com homologação')
    expect(h).toContain('>20<')
    expect(h).toContain('>36<')
    expect(h).toContain('120.670,69')
    expect(h).not.toMatch(/contratos|estimativa/)
  })
  it('não transforma parcial ou valor ausente em zero',()=>{
    const h=renderToStaticMarkup(<ResumoHomologacoesBuscaDados dados={{...base,incompleto:true,valor:null,itensComValor:0}} />)
    expect(h).toContain('Consulta parcial')
    expect(h).toContain('Não confirmado')
    expect(h).not.toContain('R$')
  })
})
