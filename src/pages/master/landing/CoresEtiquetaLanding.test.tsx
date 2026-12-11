import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CORES_SELO, conteudoPadrao, corEtiquetaItem, editarEtiquetaItem, lerConteudo, validarConteudo } from '@/lib/conteudoSite'
import { PaginaLanding } from '@/pages/landing/Landing'
import { EditorSecao } from './EditorSecao'

vi.mock('@/lib/supabase', () => ({ supabase: {}, mensagemErro: String }))
vi.mock('@/hooks/useDiasTeste', () => ({ useDiasTeste: () => 7 }))
vi.mock('@/hooks/useCatalogoPlanos', () => ({ useCatalogoPlanos: () => ({ data: [] }) }))
vi.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/components/InstalarApp', () => ({ InstalarApp: () => null }))

function fixture() {
  const base = conteudoPadrao()
  const agentes = base.secoes.find(s => s.uid === 'agentes')!
  const solucao = base.secoes.find(s => s.uid === 'produto')!
  expect(agentes.estilo).toBe('colorido')
  expect(solucao.tipo).toBe('cards')
  agentes.itens = [
    { icone: 'FileSearch', titulo: 'Leitor de testes', texto: 'Conteúdo de teste', selo: 'Disponível', cor: 'roxo' },
    { icone: 'Radar', titulo: 'Radar de testes', texto: 'Conteúdo de teste', selo: 'Etiqueta explícita', cor: 'laranja', cor_selo: 'azul' },
  ]
  solucao.itens = [{ icone: 'ShieldCheck', titulo: 'Solução de teste', texto: 'Teste', selo: 'Solução existente', cor: 'verde' }]
  const cta = base.secoes.find(s => s.tipo === 'cta')!
  cta.botao = { texto: 'CTA de teste', link: '/cadastro' }
  return { conteudo: { ...base, secoes: [solucao, agentes, cta] }, agentes, solucao }
}

describe('cores da etiqueta no editor da landing', () => {
  it('apresenta dois controles independentes e a mesma paleta de A solução', () => {
    const { agentes, solucao } = fixture()
    const editor = renderToStaticMarkup(<EditorSecao s={agentes} mudar={() => {}} />)
    const sol = renderToStaticMarkup(<EditorSecao s={solucao} mudar={() => {}} />)
    expect(editor.match(/Cor da etiqueta/g)).toHaveLength(2)
    expect(editor.match(/Cor do ícone/g)).toHaveLength(2)
    expect(sol.match(/Cor da etiqueta/g)).toHaveLength(1)
    expect(sol).not.toContain('Cor do ícone')
    for (const cor of CORES_SELO) {
      expect(editor).toContain(`value="${cor}"`)
      expect(sol).toContain(`value="${cor}"`)
    }
    expect(editor).toContain('value="azul" selected=""')
    expect(editor).toContain('value="roxo" selected=""')
  })

  it('mantém cor, etiqueta, ícone e CTA depois de salvar e reler o JSON', () => {
    const { conteudo, agentes, solucao } = fixture()
    const c = lerConteudo(JSON.parse(JSON.stringify(conteudo)))
    expect(c.secoes.find(s => s.uid === 'agentes')?.itens).toEqual(agentes.itens)
    expect(c.secoes.find(s => s.uid === 'produto')?.itens).toEqual(solucao.itens)
    expect(c.secoes.find(s => s.tipo === 'cta')?.botao).toEqual({ texto: 'CTA de teste', link: '/cadastro' })
    expect(validarConteudo(c)).toBeNull()
    expect(lerConteudo(c)).toEqual(c)
  })

  it('descarta cores fora da paleta e mantém aparência de cartões antigos sem gravar campos novos', () => {
    const { conteudo } = fixture()
    const dados = JSON.parse(JSON.stringify(conteudo))
    dados.secoes[1].itens[0].cor_selo = 'constructor'
    const c = lerConteudo(dados)
    const [legado, expresso] = c.secoes[1].itens
    expect(legado).not.toHaveProperty('cor_selo')
    expect(corEtiquetaItem(legado, 'colorido')).toBe('verde')
    expect(corEtiquetaItem({...legado, selo:'Em breve'}, 'colorido')).toBe('amarelo')
    expect(corEtiquetaItem({...expresso, selo:'Disponível'}, 'colorido')).toBe('azul')
    expect(corEtiquetaItem(c.secoes[0].itens[0], 'padrao')).toBe('verde')
  })

  it('editar texto do cartão legado mantém a cor antiga; texto não altera uma cor selecionada', () => {
    const { agentes } = fixture()
    const [legado, explicito] = agentes.itens
    expect(editarEtiquetaItem(legado, 'Novo texto', 'colorido')).toEqual({ selo: 'Novo texto', cor_selo: 'verde' })
    expect(editarEtiquetaItem(explicito, 'Disponível', 'colorido')).toEqual({ selo: 'Disponível' })
  })

  it.each([true, false])('renderiza a cor explícita, a existente e o CTA (prévia=%p)', previa => {
    const { conteudo } = fixture()
    const html = renderToStaticMarkup(<StaticRouter location="/"><PaginaLanding previa={previa} conteudo={lerConteudo(conteudo)} /></StaticRouter>)
    expect(html).toMatch(/text-sky-300[^>]*>Etiqueta explícita<\/span>/)
    expect(html).toMatch(/text-emerald-300[^>]*>Disponível<\/span>/)
    expect(html).toContain('from-orange-500 to-red-600')
    const cta = html.match(/<a(?=\s)[^>]*>(?:(?!<\/a>)[\s\S])*CTA de teste/)
    expect(cta?.[0]).toContain(previa ? 'href="/cadastro"' : 'href="/cliente/cadastro"')
  })
})
