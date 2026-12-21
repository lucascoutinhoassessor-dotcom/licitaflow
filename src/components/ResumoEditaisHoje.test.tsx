import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { diaBrasilia, type ResumoEditais } from '@/lib/resumoEditais'
import { chaveResumo, incorporarResumo, lerPerfilResumo } from '@/lib/resumoEditaisResiliente'
import ResumoEditaisHoje from './ResumoEditaisHoje'
const auth = vi.hoisted(() => ({ user: { id: 'cliente' } as { id: string } | null }))
const acesso = vi.hoisted(() => ({org:{id:'org-a',suspensa:false},empresa:{id:'emp-a'}}))
vi.mock('@/providers/AuthProvider', () => ({ useAuth: () => auth }))
vi.mock('@/providers/OrgProvider', () => ({ useOrg: () => acesso }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
afterEach(() => { auth.user = { id: 'cliente' }; acesso.org.id='org-a'; acesso.empresa.id='emp-a' })
const resumo: ResumoEditais = { data: diaBrasilia(), editais: 304, itens: 1206, editaisComItens: 93, servicos: 143, materiais: 125, ate50mil: 96, ate250mil: 50, acima250mil: 126, atualizadoEm: new Date().toISOString(), cargaCompleta: true, pausadoAte: null, valorTotal: 0, abremHoje: 0, naoDivulgado: 0, ufs: [] }
function render(dados?: ResumoEditais, termos = '', {org='org-a',empresa='emp-a',usuario='cliente',termosCache=termos,diaCache=diaBrasilia()}={}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (dados) qc.setQueryData(chaveResumo(usuario,org,empresa,diaBrasilia(),'',''), incorporarResumo(dados,dados.data,false,undefined))
  if(dados?.perfil)qc.setQueryData(['perfil',...chaveResumo(usuario,org,empresa,diaCache,termosCache,'')],
    lerPerfilResumo({...dados,perfil:{...dados.perfil,consultadoEm:new Date().toISOString()}},dados.data))
  const html = renderToStaticMarkup(<StaticRouter location="/app"><QueryClientProvider client={qc}><ResumoEditaisHoje termos={termos} /></QueryClientProvider></StaticRouter>)
  qc.clear(); return html
}
describe('panorama exclusivo do painel', () => {
  it('não renderiza indicadores sem login, mesmo com dados em cache', () => {
    auth.user = null
    expect(render(resumo)).toBe('')
  })
  it('mostra contagem parcial com cobertura acessível e atalhos filtrados', () => {
    const html = render(resumo)
    expect(html).toContain('Hoje nas licitações')
    expect(html).toContain('Detalhes de 93 de 304 licitações')
    expect(html).toContain('aria-valuenow="31"')
    expect(html).toContain('publicadas=hoje&amp;tipo=servicos')
    expect(html).toContain('publicadas=hoje&amp;faixa=ate250mil')
    expect(html).toContain('Em coleta')
    expect(html).toContain('Cadastre as palavras-chave')
  })
  it('mostra estados, prazos de propostas e as compatíveis com a empresa', () => {
    const html = render({ ...resumo, abremHoje: 37, ufs: [{ uf: 'MG', n: 40 }, { uf: 'SP', n: 22 }], perfil: { data: diaBrasilia(), compativeis: 12, limitado: false } }, 'limpeza;pneus')
    expect(html).toContain('37 prazos de propostas terminam hoje')
    expect(html).toContain('publicadas=hoje&amp;uf=SP')
    expect(html).toContain('>12<')
    expect(html).toContain('busca=limpeza%3Bpneus')
  })
  it.each([[0, '0 prazos de propostas terminam hoje'], [1, '1 prazo de propostas termina hoje']] as const)('apresenta a contagem %s dos prazos sem confundir com sessões', (abremHoje, rotulo) => {
    const html = render({ ...resumo, abremHoje })
    expect(html).toContain(rotulo)
    expect(html).not.toContain('sessões ainda hoje')
  })
  it('mostra vazio sem uma falsa cobertura de 100%', () => {
    const html = render({ ...resumo, editais: 0, editaisComItens: 0, itens: 0 })
    expect(html).toContain('Nenhuma licitação publicada hoje')
    expect(html).not.toContain('role="progressbar"')
  })
  it('não reutiliza dados de outra organização, empresa ou pessoa no mesmo dia',()=>{
    for(const chave of [{org:'org-b'},{empresa:'emp-b'},{usuario:'outro'}]) {
      const html=render(resumo,'',chave)
      expect(html).not.toContain('>304<')
      expect(html).not.toContain('>1.206<')
    }
  })
  it('não reutiliza perfil de outra empresa, outros termos ou outro dia',()=>{
    const resultado={...resumo,perfil:{data:resumo.data,compativeis:271828,limitado:false}}
    for(const chave of [{empresa:'emp-b'},{termosCache:'outros'},{diaCache:'2020-01-01'}]) {
      const html=render(resultado,'papel',chave)
      expect(html).not.toContain('271.828')
      expect(html).not.toContain('busca=papel')
    }
  })
  it('não apresenta números de outro dia como se fossem de hoje', () => {
    const html = render({ ...resumo, data: '2000-01-01', editais: 987654 })
    expect(html).not.toContain('987.654')
    expect(html).not.toContain('Ao vivo</span>')
  })
})

