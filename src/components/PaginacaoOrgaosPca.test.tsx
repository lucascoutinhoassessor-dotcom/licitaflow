import {describe,expect,it} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import PaginacaoOrgaosPca,{paginasOrgaosPca} from './PaginacaoOrgaosPca'
describe('paginação de órgãos',()=>{
  it('mostra números e resume intervalos grandes preservando os extremos',()=>{
    expect(paginasOrgaosPca(1,4)).toEqual([1,2,3,4])
    expect(paginasOrgaosPca(51,200)).toEqual([1,'antes',49,50,51,52,53,'depois',200])
    expect(paginasOrgaosPca(200,200)).toEqual([1,'antes',196,197,198,199,200])
  })
  it('marca a página ativa e mostra ambos os botões; oculta quando há só uma página',()=>{
    expect(renderToStaticMarkup(<PaginacaoOrgaosPca pagina={1} totalPaginas={1} aoMudar={()=>{}} />)).toBe('')
    const html=renderToStaticMarkup(<PaginacaoOrgaosPca pagina={2} totalPaginas={4} aoMudar={()=>{}} />)
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    for (const s of ['Anterior','Próxima','Página 2 de 4','Página 4']) expect(html).toContain(s)
  })
})
