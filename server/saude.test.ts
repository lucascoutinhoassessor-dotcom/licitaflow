import { beforeEach, describe, expect, it } from 'vitest'
import { cifrar } from './asaas.js'
import { lerMigracoes } from './migracoes.js'
import { _zerarFreio, atenderSaude, lerConfig, vigiarSaude, chaveEfetiva, manifesto, MIGRACAO_SAUDE, objetoDaFalta, refDoProjeto, registrarFalta, verificarConfiguracoes } from './saude.js'

const REF = 'abcdefghijklmnopqrst'
const TOKEN = 'sbp_' + 'a1'.repeat(20)
const ENV = { SUPABASE_URL: `https://${REF}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: 'servico', CREDENCIAIS_CHAVE: 'k'.repeat(40) }
const todos = () => manifesto().flatMap((m) => m.objetos)
const ultima = () => manifesto().filter((m) => m.objetos.length).at(-1)!

interface Chamada { url: string; corpo?: string }
/** Banco simulado: config de saúde, tabelas de configuração e o que existe no banco (para a API de gestão). */
function cenario({ config = { id: true, autocorrecao: false, faltas: [] } as Record<string, unknown> | null, presentes = todos(), tokenValido = true, tokensRecusados = [] as string[], gestaoForaDoAr = 0 } = {}) {
  const chamadasRest: Chamada[] = []
  const chamadasGestao: Chamada[] = []
  let cfg = config
  const rest = async (path: string, init: { method?: string; body?: string } = {}) => {
    chamadasRest.push({ url: path, corpo: init.body })
    if (path.startsWith('/rest/v1/plataforma_saude')) {
      if (!cfg) throw Object.assign(new Error('Could not find the table public.plataforma_saude'), { status: 404, codigo: 'PGRST205' })
      if (init.method === 'PATCH') { cfg = { ...cfg, ...JSON.parse(init.body!) }; return null }
      return [cfg]
    }
    if (path.includes('plataforma_email')) return [{ ativo: true, host: 'smtp.exemplo.com', testado_em: '2026-12-01' }]
    if (path.includes('plataforma_gateways')) return [{ ativo: true, ambiente: 'production', api_key_cifrada: 'x' }]
    if (path.includes('ia_chaves_agentes') || path.includes('ia_chaves_plataforma')) return [{ provedor: 'anthropic' }]
    if (path.includes('push_vapid')) return [{ id: true }]
    return []
  }
  let existe = new Set(presentes)
  const fetcher = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    if (url === `${ENV.SUPABASE_URL}/rest/v1/`) return Response.json({ definitions: { processos: { properties: { id: {} } } } })
    chamadasGestao.push({ url, corpo: init.body })
    if (gestaoForaDoAr-- > 0) return new Response('{}', { status: 503 })
    if (!tokenValido || tokensRecusados.some((t) => init.headers?.Authorization === `Bearer ${t}`)) return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 })
    if (url.endsWith('/database/query')) {
      const q = JSON.parse(init.body!).query as string
      if (q.startsWith('select k from')) return Response.json([...existe].map((k) => ({ k })))
      // Aplicar uma migração cria todos os objetos dela.
      const arquivo = SQLS.find((a) => q.includes(a.sql))?.nome
      const m = manifesto().find((x) => x.arquivo === arquivo)
      if (q.includes('plataforma_saude') && !cfg) cfg = { id: true, autocorrecao: false, faltas: [] }
      if (m) existe = new Set([...existe, ...m.objetos])
      return Response.json([])
    }
    return Response.json({ id: REF, name: 'licitaforce' })
  }
  return { rest, fetcher: fetcher as unknown as typeof fetch, chamadasRest, chamadasGestao, config: () => cfg }
}
const eu = { id: 'u1' }
const SQLS = lerMigracoes()

beforeEach(() => _zerarFreio())

describe('saúde do sistema', () => {
  it('identifica o projeto pelo endereço do Supabase ou pela variável', () => {
    expect(refDoProjeto(ENV)).toBe(REF)
    expect(refDoProjeto({ SUPABASE_URL: 'https://meu-dominio.com' })).toBeNull()
    expect(refDoProjeto({ SUPABASE_URL: 'https://meu-dominio.com', SUPABASE_PROJECT_REF: REF })).toBe(REF)
  })

  it('usa a chave salva no painel antes da variável da Vercel', () => {
    expect(chaveEfetiva({ token_cifrado: cifrar(TOKEN, ENV), token_final: 'a1a1' }, { ...ENV, SUPABASE_ACCESS_TOKEN: 'sbp_' + 'b'.repeat(40) })).toMatchObject({ token: TOKEN, origem: 'painel' })
    expect(chaveEfetiva(null, { ...ENV, SUPABASE_ACCESS_TOKEN: TOKEN })).toMatchObject({ origem: 'vercel', final: 'a1a1' })
    expect(chaveEfetiva(null, ENV)).toBeNull()
  })

  it('tira o nome do objeto ausente da mensagem do Supabase', () => {
    expect(objetoDaFalta("Could not find the table 'public.oportunidade_anotacoes' in the schema cache")).toBe('public.oportunidade_anotacoes')
    expect(objetoDaFalta('relation "public.x_y" does not exist')).toBe('public.x_y')
    expect(objetoDaFalta('<script>')).toBe('desconhecido')
  })

  it('guarda a falta uma vez por hora e conta as repetições', () => {
    const a = registrarFalta([], 'public.t', Date.parse('2026-12-08T10:00:00Z'))
    const b = registrarFalta(a.faltas, 'public.t', Date.parse('2026-12-08T10:30:00Z'))
    expect(b.nova).toBe(false)
    expect(b.faltas).toHaveLength(1)
    expect(b.faltas[0].vezes).toBe(2)
    expect(registrarFalta(b.faltas, 'public.t', Date.parse('2026-12-08T12:00:00Z')).faltas).toHaveLength(2)
  })

  it('aponta SMTP desligado e falta de IA como falha, com o caminho da correção', async () => {
    const rest = async (p: string) => (p.includes('plataforma_email') ? [{ ativo: false }] : p.includes('ia_chaves') ? [] : p.includes('plataforma_gateways') ? [] : [])
    const lista = await verificarConfiguracoes({ env: ENV, rest, temChave: false })
    const por = Object.fromEntries(lista.map((c) => [c.id, c]))
    expect(por.smtp).toMatchObject({ estado: 'falha', link: '/master/notificacoes' })
    expect(por['ia-agentes'].estado).toBe('falha')
    expect(por.turso.estado).toBe('falha')
    expect(por.autocorrecao.estado).toBe('atencao')
    expect(por.cifra.estado).toBe('ok')
  })

  it('tabela de configuração ausente vira falha de banco, sem derrubar as outras conferências', async () => {
    const rest = async (p: string) => { if (p.includes('plataforma_email')) throw new Error('PGRST205'); return [] }
    const lista = await verificarConfiguracoes({ env: ENV, rest, temChave: true })
    expect(lista.find((c) => c.id === 'tabela-plataforma_email')?.estado).toBe('falha')
    expect(lista.length).toBeGreaterThan(5)
  })

  it('só o master verifica e corrige', async () => {
    const c = cenario()
    await expect(atenderSaude({ body: { acao: 'saude_verificar' }, env: ENV, rest: c.rest, eu, ehMaster: false, fetcher: c.fetcher })).rejects.toMatchObject({ status: 403 })
    await expect(atenderSaude({ body: { acao: 'apagar_tudo' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })).rejects.toMatchObject({ status: 400 })
  })

  it('com a chave salva, a verificação é completa e um banco em dia não tem nada a corrigir', async () => {
    const c = cenario({ config: { id: true, autocorrecao: false, faltas: [], token_cifrado: cifrar(TOKEN, ENV), token_final: 'a1a1' } })
    const r = await atenderSaude({ body: { acao: 'saude_verificar' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })
    expect(r.diagnostico.modo).toBe('completo')
    expect(r.diagnostico.migracoes.problemas).toEqual([])
    expect(r.correcao).toBeNull()
    expect(c.chamadasGestao[0].url).toBe(`https://api.supabase.com/v1/projects/${REF}/database/query`)
  })

  it('"Corrigir agora" aplica a migração pendente, registra no log e o banco fica em dia', async () => {
    const pendente = ultima()
    const c = cenario({ config: { id: true, autocorrecao: false, faltas: [], token_cifrado: cifrar(TOKEN, ENV) }, presentes: todos().filter((o) => !pendente.objetos.includes(o)) })
    const antes = await atenderSaude({ body: { acao: 'saude_verificar' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })
    expect(antes.diagnostico.migracoes.problemas.map((p: { arquivo: string }) => p.arquivo)).toEqual([pendente.arquivo])
    expect(antes.correcao).toBeNull() // correção automática desligada: só mostra
    const depois = await atenderSaude({ body: { acao: 'saude_corrigir' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })
    expect(depois.correcao.resultados).toEqual([expect.objectContaining({ arquivo: pendente.arquivo, ok: true })])
    expect(depois.diagnostico.migracoes.problemas).toEqual([])
    const sql = SQLS.find((a) => a.nome === pendente.arquivo)!.sql
    expect(c.chamadasGestao.some((x) => (JSON.parse(x.corpo ?? '{}').query ?? '').includes(sql))).toBe(true)
    expect(c.chamadasRest.some((x) => x.url === '/rest/v1/plataforma_logs' && x.corpo?.includes('correcao'))).toBe(true)
  })

  it('sem chave, a verificação é parcial (OpenAPI) e "Corrigir agora" pede a chave', async () => {
    const c = cenario()
    const openapi = async () => Response.json({ paths: { '/processos': {} }, definitions: { processos: { properties: { id: {} } } } })
    const r = await atenderSaude({ body: { acao: 'saude_verificar' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: openapi as unknown as typeof fetch })
    expect(r.diagnostico.modo).toBe('parcial')
    expect(r.config.chave).toBeNull()
    await expect(atenderSaude({ body: { acao: 'saude_corrigir' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: openapi as unknown as typeof fetch })).rejects.toMatchObject({ status: 400 })
  })

  it('salvar a chave confere o formato e o acesso ao projeto', async () => {
    const c = cenario()
    await expect(atenderSaude({ body: { acao: 'saude_salvar_chave', token: 'abc' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })).rejects.toMatchObject({ status: 400 })
    const recusada = cenario({ tokenValido: false })
    await expect(atenderSaude({ body: { acao: 'saude_salvar_chave', token: TOKEN }, env: ENV, rest: recusada.rest, eu, ehMaster: true, fetcher: recusada.fetcher })).rejects.toMatchObject({ status: 403 })
    const r = await atenderSaude({ body: { acao: 'saude_salvar_chave', token: TOKEN }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })
    expect(r.config.chave).toEqual({ origem: 'painel', final: TOKEN.slice(-4), recusada: false })
    expect(String(c.config()!.token_cifrado)).not.toContain(TOKEN)
  })

  it('sem a tabela de saúde, a própria chave aplica a migração de saúde antes de ser guardada', async () => {
    const c = cenario({ config: null })
    const r = await atenderSaude({ body: { acao: 'saude_salvar_chave', token: TOKEN }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })
    expect(c.chamadasGestao.some((x) => x.corpo?.includes('create table if not exists public.plataforma_saude'))).toBe(true)
    expect(r.config.tabela).toBe(true)
    expect(MIGRACAO_SAUDE).toMatch(/saude_plataforma\.sql$/)
  })

  it('falta encontrada por usuário: registra sempre, corrige só com a correção automática ligada', async () => {
    const pendente = ultima()
    const desligada = cenario({ config: { id: true, autocorrecao: false, faltas: [], token_cifrado: cifrar(TOKEN, ENV) }, presentes: todos().filter((o) => !pendente.objetos.includes(o)) })
    expect(await atenderSaude({ body: { acao: 'saude_falta', objeto: "Could not find the table 'public.x'" }, env: ENV, rest: desligada.rest, eu, ehMaster: false, fetcher: desligada.fetcher })).toEqual({ corrigido: false })
    expect(desligada.config()!.faltas).toEqual([expect.objectContaining({ objeto: 'public.x', vezes: 1 })])
    expect(desligada.chamadasGestao).toEqual([])

    const ligada = cenario({ config: { id: true, autocorrecao: true, faltas: [], token_cifrado: cifrar(TOKEN, ENV) }, presentes: todos().filter((o) => !pendente.objetos.includes(o)) })
    expect(await atenderSaude({ body: { acao: 'saude_falta', objeto: 'x' }, env: ENV, rest: ligada.rest, eu, ehMaster: false, fetcher: ligada.fetcher })).toEqual({ corrigido: true })
    // Logo em seguida, outra falta não dispara nova correção (freio de 5 minutos).
    const n = ligada.chamadasGestao.length
    expect(await atenderSaude({ body: { acao: 'saude_falta', objeto: 'y' }, env: ENV, rest: ligada.rest, eu, ehMaster: false, fetcher: ligada.fetcher })).toEqual({ corrigido: false })
    expect(ligada.chamadasGestao.length).toBe(n)
  })

  it('usuário comum não liga a correção nem lê SQL', async () => {
    const c = cenario()
    for (const acao of ['saude_autocorrecao', 'saude_sql', 'saude_salvar_chave', 'saude_corrigir']) {
      await expect(atenderSaude({ body: { acao, ligar: true }, env: ENV, rest: c.rest, eu, ehMaster: false, fetcher: c.fetcher })).rejects.toMatchObject({ status: 403 })
    }
  })

  it('resumo recente vem guardado, sem consultar o banco de novo', async () => {
    const c = cenario({ config: { id: true, autocorrecao: false, faltas: [], verificado_em: new Date().toISOString(), verificacao: { resumo: { falhas: 2, atencao: 1 } } } })
    const r = await atenderSaude({ body: { acao: 'saude_resumo' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })
    expect(r.diagnostico.resumo).toEqual({ falhas: 2, atencao: 1 })
    expect(c.chamadasGestao).toEqual([])
  })

  it('SQL de uma migração só para arquivos do repositório', async () => {
    const c = cenario()
    const r = await atenderSaude({ body: { acao: 'saude_sql', arquivo: MIGRACAO_SAUDE }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })
    expect(r.sql).toContain('plataforma_saude')
    await expect(atenderSaude({ body: { acao: 'saude_sql', arquivo: '../../.env' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })).rejects.toMatchObject({ status: 404 })
  })
})

describe('chave recusada ou API de gestão fora do ar', () => {
  const RESERVA = 'sbp_' + 'b2'.repeat(20)
  const comChave = (extra = {}) => ({ id: true, autocorrecao: true, faltas: [], token_cifrado: cifrar(TOKEN, ENV), token_final: 'a1a1', ...extra })
  const faltando = () => todos().filter((o) => !ultima().objetos.includes(o))
  const aplicou = (c: ReturnType<typeof cenario>) => c.chamadasGestao.some((x) => x.corpo && !(JSON.parse(x.corpo).query as string).startsWith('select k from'))
  const pedir = (c: ReturnType<typeof cenario>, body: Record<string, unknown>, env: Record<string, string> = ENV) => atenderSaude({ body, env, rest: c.rest, eu, ehMaster: true, fetcher: c.fetcher })

  it('chave vencida: a página abre com a conferência parcial, aponta a falha e aceita a chave nova', async () => {
    const c = cenario({ config: comChave(), tokensRecusados: [TOKEN] })
    const r = await pedir(c, { acao: 'saude_verificar' })
    expect(r.diagnostico).toMatchObject({ modo: 'parcial', chave: { estado: 'recusada' } })
    expect(r.config.chave).toEqual({ origem: 'painel', final: 'a1a1', recusada: true })
    expect(r.correcao).toBeNull()
    expect(r.diagnostico.configuracoes.find((i: { id: string }) => i.id === 'autocorrecao').estado).toBe('falha')
    expect(JSON.stringify(r)).not.toContain(TOKEN)

    const nova = await pedir(c, { acao: 'saude_salvar_chave', token: RESERVA })
    expect(nova.config.chave).toEqual({ origem: 'painel', final: 'b2b2', recusada: false })
    expect((await pedir(c, { acao: 'saude_verificar' })).diagnostico.modo).toBe('completo')
  })

  it('"Corrigir agora" com a chave vencida explica o motivo e não altera nada', async () => {
    const c = cenario({ config: comChave(), tokensRecusados: [TOKEN] })
    await expect(pedir(c, { acao: 'saude_corrigir' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('recusada') })
  })

  it('API cai logo depois de aplicar: a correção feita é registrada e devolvida, não vira "nada foi alterado"', async () => {
    const c = cenario({ config: comChave(), presentes: faltando() })
    let aplicada = false
    const fetcher = (async (url: string, init: { body?: string } = {}) => {
      if (aplicada && url.includes('api.supabase.com')) return new Response('{}', { status: 503 })
      const r = await c.fetcher(url, init as RequestInit)
      if (init.body && !(JSON.parse(init.body).query as string).startsWith('select k from')) aplicada = true
      return r
    }) as unknown as typeof fetch
    const r = await atenderSaude({ body: { acao: 'saude_corrigir' }, env: ENV, rest: c.rest, eu, ehMaster: true, fetcher })
    expect(r.correcao.resultados[0].ok).toBe(true)
    expect(c.chamadasRest.some((x) => x.url === '/rest/v1/plataforma_logs')).toBe(true)
  })

  it('passa para a chave da Vercel quando a do painel vence, e ainda corrige', async () => {
    const c = cenario({ config: comChave(), presentes: faltando(), tokensRecusados: [TOKEN] })
    const r = await pedir(c, { acao: 'saude_verificar' }, { ...ENV, SUPABASE_ACCESS_TOKEN: RESERVA })
    expect(r.diagnostico).toMatchObject({ modo: 'completo', chave: { estado: 'ok', recusadas: [{ origem: 'painel', final: 'a1a1' }] } })
    expect(r.correcao.resultados[0].ok).toBe(true)
    expect(r.config.chave).toEqual({ origem: 'vercel', final: 'b2b2', recusada: false })
  })

  it('falha passageira: repete a leitura; se persistir, fica parcial sem acusar a chave nem corrigir', async () => {
    const uma = cenario({ config: comChave(), gestaoForaDoAr: 1 })
    expect((await pedir(uma, { acao: 'saude_verificar' })).diagnostico.modo).toBe('completo')
    const fora = cenario({ config: comChave(), presentes: faltando(), gestaoForaDoAr: 99 })
    const r = await pedir(fora, { acao: 'saude_verificar' })
    expect(r.diagnostico).toMatchObject({ modo: 'parcial', chave: { estado: 'indisponivel' } })
    expect(r.config.chave.recusada).toBe(false)
    expect(aplicou(fora)).toBe(false)
  })

  it('chave de serviço recusada não vira "sessão expirada"', async () => {
    await expect(lerConfig(async () => { throw Object.assign(new Error('Invalid API key'), { status: 401 }) })).rejects.toMatchObject({ status: 503, message: expect.stringContaining('SUPABASE_SERVICE_ROLE_KEY') })
  })

  const ronda = (c: ReturnType<typeof cenario>) => vigiarSaude({ token: 'f'.repeat(32), chamar: c.rest, env: ENV, fetcher: c.fetcher, esperaMs: 0 })
  const avisos = (c: ReturnType<typeof cenario>) => c.chamadasRest.filter((x) => x.url.endsWith('/vigia_cargas_avisar')).map((x) => JSON.parse(x.corpo!))

  it('ronda: aplica o que falta só com a correção automática ligada', async () => {
    const ligada = cenario({ config: comChave(), presentes: faltando() })
    expect(await ronda(ligada)).toEqual({ situacao: 'ok', aplicadas: 1 })
    expect(ligada.config()!.correcao).toMatchObject({ origem: 'vigia (de hora em hora)' })
    expect(avisos(ligada)).toEqual([])
    const desligada = cenario({ config: comChave({ autocorrecao: false }), presentes: faltando() })
    expect(await ronda(desligada)).toEqual({ situacao: 'ok', aplicadas: 0 })
    expect(aplicou(desligada)).toBe(false)
  })

  it('ronda: avisa os masters quando a chave vence, sem mostrar a chave', async () => {
    const c = cenario({ config: comChave(), tokensRecusados: [TOKEN] })
    expect(await ronda(c)).toEqual({ situacao: 'recusada', aplicadas: 0 })
    expect(avisos(c)).toHaveLength(1)
    expect(avisos(c)[0].p_chave).toMatch(/^saude:chave:\d{4}-\d{2}-\d{2}$/)
    expect(JSON.stringify(avisos(c))).not.toContain(TOKEN)
  })

  it('ronda: exige o token do agendador e não repete uma verificação recente', async () => {
    const c = cenario({ config: comChave() })
    const negar = async (p: string, i?: { method?: string; body?: string }) => { if (p.includes('lembretes_autorizar')) throw new Error('Token inválido'); return c.rest(p, i) }
    await expect(vigiarSaude({ token: 'x', chamar: negar, env: ENV, fetcher: c.fetcher })).rejects.toThrow('Token')
    expect(await ronda(cenario({ config: comChave({ verificado_em: new Date().toISOString() }) }))).toEqual({ situacao: 'recente' })
    expect(await ronda(cenario())).toEqual({ situacao: 'sem_chave' })
    expect(c.chamadasGestao).toEqual([])
  })
})
