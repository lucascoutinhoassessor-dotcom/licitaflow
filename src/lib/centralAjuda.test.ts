import { describe, expect, it } from 'vitest'
import { CATEGORIAS_AJUDA, combinaBusca, encontrarTutorialAjuda, linkTutorialAjuda, TUTORIAIS, TUTORIAL_SENTINELA } from './centralAjuda'
import { LINK_APP_ANDROID, LINK_APP_LICITAFORCE } from './triadeVigia'

describe('Ajuda do Sentinela no Android', () => {
  it('abre cada guia contextual pelo ID na Central de Ajuda', () => {
    for (const id of Object.values(TUTORIAL_SENTINELA)) {
      const link = new URL(linkTutorialAjuda(id), 'https://licitaforce.com.br')
      expect(link.pathname).toBe('/suporte')
      const guia = encontrarTutorialAjuda(link.searchParams.get('tutorial'))
      expect(guia).toMatchObject({ id, categoria: 'sentinela' })
      expect(guia?.passos.length).toBeGreaterThan(2)
    }
    expect(encontrarTutorialAjuda('nao-existe')).toBeNull()
    expect(encontrarTutorialAjuda(null)).toBeNull()
  })

  it('mantém os guias pesquisáveis, sem IDs duplicados ou categoria ausente', () => {
    expect(new Set(TUTORIAIS.map((t) => t.id)).size).toBe(TUTORIAIS.length)
    expect(CATEGORIAS_AJUDA.some((c) => c.id === 'sentinela')).toBe(true)
    const guia = encontrarTutorialAjuda(TUTORIAL_SENTINELA.permissoes)!
    expect(combinaBusca('notificacoes', guia.titulo, guia.resumo, ...guia.passos)).toBe(true)
    expect(guia.dica).toContain('Não é preciso ativar um serviço de acessibilidade')
  })

  it('não confunde o instalador do vigia com o do painel de PDFs', () => {
    expect(encontrarTutorialAjuda(TUTORIAL_SENTINELA.instalar)?.download?.url).toBe(LINK_APP_ANDROID)
    expect(encontrarTutorialAjuda('pdf-contratos-financeiro')?.download?.url).toBe(LINK_APP_LICITAFORCE)
    expect(LINK_APP_ANDROID).not.toBe(LINK_APP_LICITAFORCE)
  })
})
