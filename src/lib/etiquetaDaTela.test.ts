import { describe, expect, it } from 'vitest'
import { idsEtiquetaDaTela } from './etiquetaDaTela'

describe('etiqueta da tela aberta', () => {
  it.each([
    ['/app/agentes', ['agentes']],
    ['/app/agentes/sentinela', ['recurso-agente-sentinela']],
    ['/app/agentes/radar', ['recurso-agente-radar']],
    ['/app/agentes/cotador/123', ['recurso-agente-cotador']],
    ['/app/agentes/leitor/1/2026/3', ['recurso-agente-leitor']],
    ['/app/agentes/fornecedores', ['recurso-fornecedores-ia']],
    ['/app/agentes/termometro', ['recurso-agente-termometro']],
    ['/app/juridico/impugnacao', ['recurso-juridico-impugnacao', 'recurso-agente-juridico', 'juridico']],
    ['/app/processos', ['processos']],
    ['/app', []],
  ])('%s', (rota, ids) => expect(idsEtiquetaDaTela(rota)).toEqual(ids))
})
