import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ResumoParticipacoesEmpresa } from './ParticipacoesIdentificadasEmpresa'
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const recorte = { competitivas: 3, diretasSemDisputa: 1, outrasModalidades: 0, naoClassificadas: 1, consultadas: 5, homologacoesIdentificadas: 8, resultadosParciais: true }

it('mostra um mínimo de disputas e separa diretas, cobertura e ressalvas', () => {
  const html = renderToStaticMarkup(<ResumoParticipacoesEmpresa dados={recorte} />)
  expect(html).toContain('Pelo menos 3')
  expect(html).toContain('Contratações diretas sem disputa identificadas à parte')
  expect(html).toContain('5 de 8')
  expect(html).toContain('Não é o total de propostas')
  expect(html).toContain('parcial')
})

it('falta de participação comprovada não aparece como contagem zero', () => {
  const html = renderToStaticMarkup(<ResumoParticipacoesEmpresa dados={{ ...recorte, competitivas: 0, consultadas: 0, diretasSemDisputa: 0, naoClassificadas: 0 }} />)
  expect(html).toContain('Sem mínimo comprovado nesta consulta')
  expect(html).not.toContain('Pelo menos 0')
})
