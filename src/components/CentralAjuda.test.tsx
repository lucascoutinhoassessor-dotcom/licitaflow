import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { CentralAjuda } from './CentralAjuda'

vi.mock('react-router-dom', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-router-dom')>(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}))

afterEach(() => vi.unstubAllGlobals())

function renderizarAjuda(userAgent: string) {
  vi.stubGlobal('navigator', { userAgent })
  return renderToStaticMarkup(<CentralAjuda aoContatar={() => {}}>{null}</CentralAjuda>)
}

it('mostra na Central de Ajuda a versão da instalação atual, sem fixar a mais recente', () => {
  const html = renderizarAjuda('Mozilla/5.0 Android LicitaForceApp/1.0.5')
  expect(html).toContain('LicitaForce Android · versão instalada 1.0.5')
  expect(html).not.toContain('LicitaForce Android · versão instalada 1.0.6')
})

it('não apresenta uma versão de APK no navegador nem no Sentinela', () => {
  expect(renderizarAjuda('Mozilla/5.0 Chrome/122')).not.toContain('LicitaForce Android · versão instalada')
  expect(renderizarAjuda('Mozilla/5.0 LicitaForceSentinela/1.2.7')).not.toContain('LicitaForce Android · versão instalada')
})
