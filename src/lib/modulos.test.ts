import { describe, expect, it } from 'vitest'
import { Radar } from 'lucide-react'
import { estadoDe, filtrarGrupos, filtrarItens, idModulo, AREA_MERCADOS, CATALOGO_MODULOS } from './modulos'
import { NAV_CONTA } from './navegacao'

const item = (rota: string, fase?: string) => ({ rota, rotulo: rota, icone: Radar, fase })

describe('liberação de módulos', () => {
  it('master encontra Pregão ao Vivo uma única vez no grupo Disputa', () => {
    const modulos = CATALOGO_MODULOS.filter((m) => m.id === 'pregao-ao-vivo')
    expect(modulos).toHaveLength(1)
    expect(modulos[0]).toMatchObject({ rotulo: 'Pregão ao Vivo', grupo: 'Disputa' })
  })
  it('identifica o módulo pela rota', () => {
    expect(idModulo('/app/processos')).toBe('processos')
    expect(idModulo('/app/processos/123')).toBe('processos')
    expect(idModulo('/app/tarefas')).toBe('processos')
    expect(CATALOGO_MODULOS.find((m) => m.id === 'processos')?.rotulo).toBe('Processos')
    expect(idModulo('/suporte')).toBe('suporte')
    expect(idModulo('/app')).toBeNull()
    expect(idModulo('/app/compras/12345678901234567')).toBe('historico-precos')
  })
  it('módulo novo, sem cadastro, nasce oculto', () => {
    expect(estadoDe({ processos: 'liberado' }, '/app/analise-mercado')).toBe('oculto')
  })
  it('enquanto carrega esconde o controlável; se a consulta falhar mostra tudo', () => {
    expect(estadoDe(null, '/app/processos')).toBe('oculto')
    expect(estadoDe(undefined, '/app/processos')).toBe('liberado')
  })
  it('telas essenciais da conta nunca somem', () => {
    expect(estadoDe({}, '/app/plano')).toBe('liberado')
    expect(estadoDe(null, '/suporte')).toBe('liberado')
    expect(CATALOGO_MODULOS.some((m) => ['plano', 'cobrancas', 'suporte', 'configuracoes'].includes(m.id))).toBe(false)
  })
  it('área Mercados especializados é controlada pelo master (oculto, em breve, plano/cliente, liberado)', () => {
    expect(idModulo('/mercados')).toBe('mercados')
    expect(AREA_MERCADOS.id).toBe('mercados')
    expect(CATALOGO_MODULOS.some((m) => m.id === 'mercados')).toBe(true)
    // Sem registro no banco continua aberta, como era antes; enquanto carrega fica escondida como as demais.
    expect(estadoDe({}, '/mercados')).toBe('liberado')
    expect(estadoDe(null, '/mercados')).toBe('oculto')
    expect(estadoDe({ mercados: 'oculto' }, '/mercados')).toBe('oculto')
    expect(estadoDe({ mercados: 'em_breve' }, '/mercados')).toBe('em_breve')
    const menu = (mercados: string) => filtrarItens(NAV_CONTA, { mercados }).find((i) => i.rota === '/mercados')
    expect(menu('oculto')).toBeUndefined()
    expect(menu('em_breve')?.fase).toBe('em breve')
    expect(menu('liberado')).toBeDefined()
  })
  it('oculto sai do menu, em breve ganha selo, liberado perde o selo fixo', () => {
    const r = filtrarItens([item('/app/a'), item('/app/b'), item('/app/agentes', 'F2')], { a: 'oculto', b: 'em_breve', agentes: 'liberado' })
    expect(r.map((i) => i.rota)).toEqual(['/app/b', '/app/agentes'])
    expect(r[0].fase).toBe('em breve')
    expect(r[1].fase).toBeUndefined()
  })
  it('grupo sem nenhum módulo visível some do menu', () => {
    const g = filtrarGrupos([{ id: 'x', rotulo: 'X', icone: Radar, itens: [item('/app/a')] }], { a: 'oculto' })
    expect(g).toHaveLength(0)
  })
  it('itens de uma mesma área viram um módulo só', () => {
    const juridico = CATALOGO_MODULOS.filter((m) => m.id === 'juridico')
    expect(juridico).toHaveLength(1)
    expect(juridico[0].rotulo).toBe('Jurídico')
    expect(new Set(CATALOGO_MODULOS.map((m) => m.id)).size).toBe(CATALOGO_MODULOS.length)
    expect(idModulo('/app/juridico/recurso')).toBe('juridico')
  })
})

describe('liberação por função dentro do mesmo módulo', () => {
  const base = { agentes: 'liberado', juridico: 'liberado', 'pregao-ao-vivo': 'liberado', processos: 'liberado', 'analise-empresas': 'liberado' }
  it('preserva funções existentes sem cadastro e não esconde outros agentes ao ocultar o Radar', () => {
    const e = { ...base, 'recurso-localizar-edital': 'liberado', 'recurso-agente-radar': 'oculto' }
    expect(estadoDe(e, '/app/agentes')).toBe('liberado')
    expect(estadoDe(e, '/app/agentes/radar?sugestao=12')).toBe('oculto')
    expect(estadoDe(e, '/app/agentes/sentinela')).toBe('liberado')
    expect(estadoDe(e, '/app/agentes/cotador/456')).toBe('liberado')
  })
  it('módulo pai nunca é reaberto por uma liberação do filho', () => {
    expect(estadoDe({ ...base, agentes: 'oculto', 'recurso-agente-radar': 'liberado' }, '/app/agentes/radar')).toBe('oculto')
    expect(estadoDe({ ...base, agentes: 'em_breve', 'recurso-agente-radar': 'liberado' }, '/app/agentes/radar')).toBe('em_breve')
  })
  it('separa cinco peças, página do instalador e tarefas dos seus módulos', () => {
    const e = { ...base, 'recurso-juridico-recurso': 'em_breve', 'recurso-pregao-instalador': 'oculto', 'recurso-tarefas': 'oculto' }
    expect(estadoDe(e, '/app/juridico/recurso')).toBe('em_breve')
    expect(estadoDe(e, '/app/juridico/impugnacao')).toBe('liberado')
    expect(estadoDe(e, '/app/pregao-ao-vivo')).toBe('liberado')
    expect(estadoDe(e, '/app/pregao-ao-vivo/instalar')).toBe('oculto')
    expect(estadoDe(e, '/app/processos')).toBe('liberado')
    expect(estadoDe(e, '/app/tarefas')).toBe('oculto')
  })
  it('mantém a lista de empresas quando a ficha detalhada é oculta', () => {
    const e = { ...base, 'recurso-analise-detalhes-empresa': 'oculto' }
    expect(estadoDe(e, '/app/analise-empresas/')).toBe('liberado')
    expect(estadoDe(e, '/app/analise-empresas/11222333000144')).toBe('oculto')
  })
})
