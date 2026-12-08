import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import PregaoAoVivo from './PregaoAoVivo'

vi.mock('@/hooks/useModulos', () => ({ useRecursos: () => ({
  estado: (id: string) => id.endsWith('comprasgov') ? 'oculto' : id.endsWith('pcp') ? 'em_breve' : 'liberado',
}) }))
vi.mock('@/components/PregaoAoVivo', () => ({
  CartaoComputadores: () => null,
  LinhaDoTempo: ({ sessoes }: { sessoes: { titulo: string }[] }) => <p>{sessoes.map(s => s.titulo).join(', ')}</p>,
  useSessoes: () => ({ data: [
    { id: '1', titulo: 'Pregão governamental de exemplo', portal: 'comprasgov', chave: 'abc', situacao: 'acompanhando', sinal_em: new Date().toISOString() },
    { id: '2', titulo: 'Pregão BLL de exemplo', portal: 'bll', chave: 'def', situacao: 'acompanhando', sinal_em: new Date().toISOString() },
  ] }),
}))
it('filtra os portais e mantém a sessão histórica sem apresentá-la como ativa', () => {
  const html = renderToStaticMarkup(<StaticRouter location="/app/pregao-ao-vivo"><PregaoAoVivo /></StaticRouter>)
  expect(html).toContain('1 ao vivo')
  expect(html).toContain('portal indisponível')
  expect(html).toContain('Portal de Compras Públicas')
  expect(html).toContain('Em breve')
  expect(html).toContain('Acompanha a sala, sem lances automáticos')
  expect(html).not.toContain('Acompanha a sala e permite a máquina de lances')
})
