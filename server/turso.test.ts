import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { buscarTurso, clienteTurso, coletarRodada, iminenciaPCPTurso, itensTurso, LIMITE_CONTAGEM, limiteContagem, linhas, montarFiltros, orgaosTurso, urlHttp } from './turso.js'
import { consultaFts, diaUtil, filtroDescricao, portalDe, raiz, tempo, tipoPeloObjeto } from './turso-regras.js'
import { criarHandler } from './oportunidades.js'
import { PAGINA_PCP } from './pcp-iminencia.fixture'

/** "Turso" local: o mesmo SQL rodando no SQLite do Node, com a resposta no formato do /v2/pipeline. */
function tursoLocal() {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  const db = new DatabaseSync(':memory:')
  const tipo = (v: unknown) => v === null ? { type: 'null' } : typeof v === 'number' || typeof v === 'bigint' ? (Number.isInteger(Number(v)) ? { type: 'integer', value: String(v) } : { type: 'float', value: Number(v) }) : { type: 'text', value: String(v) }
  async function pipeline(comandos: [string, unknown[]?][]) {
    return comandos.map(([sql, args = []]) => {
      const st = db.prepare(sql)
      const rows = st.all(...(args.map((a) => (typeof a === 'boolean' ? Number(a) : a)) as never[])) as Record<string, unknown>[]
      const cols = rows.length ? Object.keys(rows[0]) : []
      return { type: 'ok', response: { type: 'execute', result: { cols: cols.map((name) => ({ name })), rows: rows.map((r) => cols.map((c) => tipo(r[c]))) } } }
    })
  }
  async function transacao(comandos: [string, unknown[]?][]) {
    db.exec('begin')
    try {
      const escritas: number[] = []
      for (const comando of comandos) {
        await pipeline([comando])
        const { n } = db.prepare('select changes() n').get() as { n: number }
        escritas.push(n)
      }
      db.exec('commit')
      return escritas
    } catch (e) { db.exec('rollback'); throw e }
  }
  return {
    db, pipeline, transacao,
    consultar: async (sql: string, args?: unknown[]) => linhas((await pipeline([[sql, args]]))[0]),
    lote: async (comandos: [string, unknown[]?][]) => (await pipeline(comandos)).map(linhas),
    prepararEsquema: async () => { const { ESQUEMA } = await import('./turso.js'); return pipeline(ESQUEMA.map((s: string) => [s])) },
  }
}

// Recriar a fixture não deve mudar a data da fonte se o teste cruzar um segundo.
const instanteFixture = Date.now()
const dias = (n: number) => new Date(instanteFixture + n * 86400_000)
const pncpData = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 19) // horário de Brasília, sem fuso
function edital(seq: number, extra: Record<string, unknown> = {}) {
  return {
    numeroControlePNCP: `12345678000199-1-${String(seq).padStart(6, '0')}/2026`, orgaoEntidade: { cnpj: '12345678000199', razaoSocial: 'PREFEITURA DE VARGINHA' },
    anoCompra: 2026, sequencialCompra: seq, numeroCompra: String(seq), modalidadeId: 6, modalidadeNome: 'Pregão - Eletrônico', situacaoCompraId: 1,
    unidadeOrgao: { ufSigla: 'MG', municipioNome: 'Varginha' }, objetoCompra: 'Aquisição de material de escritório', valorTotalEstimado: 1000, srp: false,
    linkSistemaOrigem: 'https://www.portaldecompraspublicas.com.br/processos/x', dataPublicacaoPncp: pncpData(dias(-2)), dataEncerramentoProposta: pncpData(dias(5)),
    dataAtualizacaoGlobal: pncpData(dias(-1)), ...extra,
  }
}

describe('regras da base rápida', () => {
  it('portal pelo link e, na falta, pelo nome do sistema', () => {
    expect(portalDe({ linkSistemaOrigem: 'https://cnetmobile.estaleiro.serpro.gov.br/x' })).toBe('comprasnet')
    expect(portalDe({ usuarioNome: 'BLL Compras' })).toBe('bll')
    expect(portalDe({})).toBe('outros')
    expect(portalDe({ linkSistemaOrigem: 'https://licitacoes1.caixa.gov.br/sicve-web/public/view/portal/portal.jsf' })).toBe('caixa')
    expect(portalDe({ linkSistemaOrigem: 'https://licitacoes1.caixa.gov.br.example.com/' })).toBe('outros')
    // Portais que caíam em "outros" até 28/11/2026.
    expect(portalDe({ usuarioNome: 'Novo BBMNET Licitações' })).toBe('bbmnet')
    expect(portalDe({ linkSistemaOrigem: 'https://app2.licitardigital.com.br/x' })).toBe('licitardigital')
    expect(portalDe({ usuarioNome: 'IPM Sistemas' })).toBe('municipais')
    expect(portalDe({ usuarioNome: 'Betha Sistemas' })).toBe('municipais')
    expect(portalDe({ usuarioNome: 'BAHIA SECRETARIA DA ADMINISTRACAO' })).toBe('bahia')
    expect(portalDe({ usuarioNome: 'Secretaria de Estado da Administração e da Previdência do Estado do Paraná - SEAP-PR' })).toBe('parana')
    // Revisão portal a portal: nomes e endereços que os portais usam no PNCP.
    expect(portalDe({ usuarioNome: 'CAIXA ECONOMICA FEDERAL' })).toBe('caixa')
    expect(portalDe({ usuarioNome: 'PROCERGS - CENTRO DE TECNOLOGIA', linkSistemaOrigem: 'https://www.pregaobanrisul.com.br/x' })).toBe('banrisul')
    expect(portalDe({ usuarioNome: 'Secretaria de Estado da Administração de Santa Catarina' })).toBe('elic')
    expect(portalDe({ usuarioNome: 'Secretaria de Administração do Estado de Pernambuco' })).toBe('pe')
    expect(portalDe({ linkSistemaOrigem: 'http://portaldecompras.recife.pe.gov.br/x' })).toBe('recife')
    expect(portalDe({ usuarioNome: 'Compras Pará' })).toBe('para')
    expect(portalDe({ usuarioNome: 'Licita + Brasil' })).toBe('licitamais')
    expect(portalDe({ usuarioNome: 'Instituto Municipal de Administração Pública - IMAP' })).toBe('municipais')
  })
  it('palavra-chave vira consulta por prefixo, com plural reduzido e ";" como "ou"', () => {
    expect(raiz('computadores')).toBe('computador')
    expect(raiz('licitacoes')).toBe('licitac')
    expect(consultaFts('Notebooks de 15"; cadeira')).toBe('("notebook"* AND "15"*) OR ("cadeira"*)')
    expect(consultaFts('de da')).toBeNull()
  })
  it('tipo pelo objeto, horário de Brasília e dia útil', () => {
    expect(tipoPeloObjeto('Prestação de serviços de limpeza')).toBe('S')
    expect(tipoPeloObjeto('Aquisição de notebooks')).toBe('M')
    expect(tempo('2026-11-23T09:00:00')).toBe('2026-11-23T12:00:00.000Z')
    expect(diaUtil('2026-11-23T12:00:00.000Z')).toBe(1) // segunda
    expect(diaUtil('2026-11-20T15:00:00.000Z')).toBe(0) // Consciência Negra
    expect(diaUtil('2026-11-22T15:00:00.000Z')).toBe(0) // domingo
    expect(urlHttp('libsql://licitaforce-x.aws-sa-east-1.turso.io')).toBe('https://licitaforce-x.aws-sa-east-1.turso.io')
    expect(clienteTurso({})).toBeNull()
  })
  it('recusa filtros inválidos', () => {
    const agora = new Date(instanteFixture).toISOString()
    expect(montarFiltros({ modalidades: [], portais: [] }, agora)).toEqual(montarFiltros({}, agora))
    expect(() => montarFiltros({ minimo: '10', maximo: '5' })).toThrow('Valores')
  })
  it('não manda meio emoji para o Turso', async () => {
    const corpos: string[] = []
    const fetcher = (async (_u: string, o: { body: string }) => { corpos.push(o.body); return new Response(JSON.stringify({ results: [{ type: 'ok', response: { type: 'execute', result: { cols: [], rows: [] } } }, { type: 'ok' }] })) }) as unknown as typeof fetch
    const t = clienteTurso({ TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: 't' }, fetcher)!
    await t.pipeline([['select ?', ['papel 😀'.slice(0, 7)]]])
    expect(corpos[0]).not.toMatch(/\\ud83d/i)
    expect(JSON.parse(corpos[0]).requests[0].stmt.args[0].value).toBe('papel \ufffd')
  })
  it('prazo a partir de hoje inclui apenas editais com prazo em andamento', () => {
    const agora = '2026-12-17T22:00:00.000Z' // 19h em Brasília
    const hoje = montarFiltros({ aberturaDe: '2026-12-17', aberturaAte: '2026-12-31' }, agora)
    expect(hoje.args).not.toContain('2026-12-17T03:00:00.000Z')
    expect(hoje.args).toContain(agora)
    expect(hoje.onde).toContain('coalesce(e.situacao, 1) = 1')
    const semInicio = montarFiltros({}, agora)
    expect(semInicio.args).toContain(agora)
  })
  it('confere acentos, prefixos e alternativas na descrição do item', () => {
    const turso = tursoLocal()
    turso.db.exec('create table itens(descricao text)')
    turso.db.prepare('insert into itens values(?)').run('INSTALAÇÃO de câmeras e roteadores')
    for (const [termo, esperado] of [['instalacao de camera', 1], ['notebook; roteador', 1], ['camera notebook', 0], ['tala', 0]] as const) {
      const f = filtroDescricao(termo)
      expect(turso.db.prepare('select count(*) n from itens i where ' + f.sql).get(...f.args)?.n).toBe(esperado)
    }
  })
})

describe('coleta e busca no Turso', () => {
  async function preparar() {
    const turso = tursoLocal()
    const editais = [
      edital(1, { objetoCompra: 'Aquisição de computadores e notebooks para a secretaria' }),
      edital(2, { objetoCompra: 'Prestação de serviços de limpeza predial', unidadeOrgao: { ufSigla: 'SP', municipioNome: 'Campinas' }, valorTotalEstimado: 50000 }),
      edital(3, { objetoCompra: 'Registro de preços para futura aquisição de material de consumo', srp: true }),
      edital(4, { objetoCompra: 'Aquisição de cadeiras', dataEncerramentoProposta: pncpData(dias(-5)), situacaoCompraId: 4 }), // encerrado: vai para o histórico
      edital(5, { objetoCompra: 'Dispensa para compra de água', modalidadeId: 8, dataEncerramentoProposta: pncpData(dias(-5)) }), // dispensa encerrada: fora do histórico
      edital(6, { objetoCompra: 'Aquisição de mesas', dataEncerramentoProposta: pncpData(dias(-1200)) }), // fora dos 3 anos
    ]
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/contratacoes/proposta') && url.includes('codigoModalidadeContratacao=6&pagina=1')) return new Response(JSON.stringify({ data: editais, totalPaginas: 1 }))
      if (url.includes('/compras/2026/3/itens')) return new Response(JSON.stringify([{ numeroItem: 1, descricao: 'Notebook i5 16GB', materialOuServico: 'M', valorUnitarioEstimado: 4500, tipoBeneficio: 1, quantidade: 10 }, { numeroItem: 2, descricao: 'Grampeador', materialOuServico: 'M', valorUnitarioEstimado: 30, tipoBeneficio: 4 }]))
      if (url.includes('/itens?')) return new Response('[]')
      return new Response(null, { status: 204 })
    })
    const feitos = await coletarRodada(turso as never, { fetcher: fetcher as never, prazo: Date.now() + 40_000, maxConsultas: 60, intervaloMs: 0 })
    return { turso, feitos }
  }

  it('coleta publicações futuras mesmo quando ainda não aparecem no recebimento de propostas', async () => {
    const turso = tursoLocal()
    const fetcher = async (url: string) => url.includes('/contratacoes/publicacao') && url.includes('codigoModalidadeContratacao=6')
      ? new Response(JSON.stringify({ data: [edital(100, { objetoCompra: 'Edital publicado para recebimento futuro', dataAberturaProposta: pncpData(dias(3)), dataEncerramentoProposta: pncpData(dias(10)) })], totalPaginas: 1 }))
      : new Response(null, { status: 204 })
    const feitos = await coletarRodada(turso as never, { fetcher: fetcher as never, prazo: Date.now() + 40_000, maxConsultas: 40, intervaloMs: 0 })
    expect(feitos).toContainEqual(expect.objectContaining({ etapa: 'publicacoes-recentes', gravados: 1 }))
    expect((await buscarTurso(turso as never, { busca: 'recebimento futuro', modalidades: [], portais: [] })).data.map((c) => c.sequencialCompra)).toEqual([100])
  })

  it('revisita publicações no mesmo dia sem reler a semana inteira',async()=>{
    const t=tursoLocal(),hoje=new Date(),data=hoje.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'}).replace(/-/g,'')
    await t.prepararEsquema()
    await t.pipeline([["insert or replace into coleta_estado(chave,valor,atualizado_em) values('publicacoes-recentes-6',?,datetime('now'))",[`${data}:1:ok:semana`]],["insert or replace into coleta_estado(chave,valor,atualizado_em) values('publicacoes-recentes-6-concluida_em',?,datetime('now'))",[new Date(hoje.getTime()-16*60000).toISOString()]]])
    const chamadas:string[]=[],fetcher=async(u:string)=>{chamadas.push(u);return new Response(null,{status:204})}
    await coletarRodada(t as never,{fetcher:fetcher as never,hoje,maxConsultas:40,intervaloMs:0})
    expect(chamadas.some(u=>u.includes(`/contratacoes/publicacao?dataInicial=${data}&dataFinal=${data}&codigoModalidadeContratacao=6`))).toBe(true)
  })

  it('carga completa grava os editais, os itens e marca a carga como concluída', async () => {
    const { turso, feitos } = await preparar()
    expect(feitos).toContainEqual(expect.objectContaining({ etapa: 'carga', modalidade: 6, gravados: 4 })) // o encerrado há 5 dias entra no histórico; a dispensa encerrada e o de 400 dias, não
    expect(feitos).toContainEqual(expect.objectContaining({ etapa: 'itens' }))
    const [e] = await turso.consultar('select count(*) n, sum(itens_completos) c from editais where encerramento >= ?', [new Date().toISOString()])
    expect(e).toEqual({ n: 3, c: 3 })
    expect((await turso.consultar("select valor from coleta_estado where chave = 'carga_completa_em'")).length).toBe(1)
    expect((await turso.consultar("select portal, tipo_objeto from editais where sequencial = 1"))[0]).toEqual({ portal: 'pcp', tipo_objeto: 'M' })
  })

  it('migra o FTS antigo para o rowid do edital e apaga sem varrer a tabela', async () => {
    const { turso } = await preparar()
    const { MIGRAR_FTS_ROWID, gravarEditais } = await import('./turso.js')
    // Simula a base antiga: linhas do FTS com rowid que não bate com o do edital.
    turso.db.exec("create table v as select controle, texto from editais_fts; delete from editais_fts; insert into editais_fts(rowid, controle, texto) select 1000 + rowid, controle, texto from v; delete from coleta_estado where chave = 'fts_rowid'")
    await turso.transacao(MIGRAR_FTS_ROWID as never)
    expect(await turso.consultar('select count(*) n from editais_fts f join editais e on e.rowid = f.rowid and e.controle = f.controle')).toEqual([{ n: 4 }])
    expect(await turso.consultar('select count(*) n from itens_fts f join editais e on e.rowid = f.rowid and e.controle = f.controle')).toEqual([{ n: 1 }])
    expect((await buscarTurso(turso as never, { busca: 'grampeador' })).data.map((c) => c.sequencialCompra)).toEqual([3])
    // Edital que mudou: troca a linha do FTS, sem duplicar.
    expect(await gravarEditais(turso as never, [edital(1, { objetoCompra: 'Aquisição de impressoras', dataAtualizacaoGlobal: pncpData(dias(0)) })])).toBe(1)
    expect(await turso.consultar('select count(*) n from editais_fts')).toEqual([{ n: 4 }])
    expect((await buscarTurso(turso as never, { busca: 'impressora' })).totalRegistros).toBe(1)
    expect((await buscarTurso(turso as never, { busca: 'computador' })).totalRegistros).toBe(0)
    const plano = turso.db.prepare("explain query plan delete from editais_fts where rowid = (select rowid from editais where controle = 'x')").all() as { detail: string }[]
    expect(plano[0].detail).toContain('VIRTUAL TABLE INDEX 0:=') // busca pelo rowid; o antigo era 'INDEX 0:' (varredura)
  })

  it('não regrava edital que não mudou na fonte', async () => {
    const { turso } = await preparar()
    const { gravarEditais } = await import('./turso.js')
    expect(await gravarEditais(turso as never, [edital(1, { objetoCompra: 'Aquisição de computadores e notebooks para a secretaria' })])).toBe(0)
    expect(await gravarEditais(turso as never, [edital(1, { dataAtualizacaoGlobal: pncpData(dias(0)) })])).toBe(1)
  })

  it('devolve os itens guardados no formato do PNCP (reserva da página do edital)', async () => {
    const { turso } = await preparar()
    const itens = await itensTurso(turso as never, '12345678000199-1-000003/2026')
    expect(itens?.map((i) => [i.numeroItem, i.descricao, i.valorUnitarioEstimado, i.materialOuServico])).toEqual([[1, 'Notebook i5 16GB', 4500, 'M'], [2, 'Grampeador', 30, 'M']])
    expect(await itensTurso(turso as never, '12345678000199-1-000999/2026')).toBeNull()
  })

  it('busca com os mesmos filtros da tela', async () => {
    const { turso } = await preparar()
    const todos = await buscarTurso(turso as never, {})
    expect(todos.totalRegistros).toBe(3) // o encerrado fica de fora
    expect(todos.catalogo.carga_inicial_concluida).toBe(true)
    // Órgãos só sob demanda (o seletor pede quando abre): a busca não agrupa os abertos.
    expect(todos.orgaos).toEqual([]); expect(todos.orgaosSobDemanda).toBe(true); expect(todos.totalLimitado).toBe(false)
    expect(await orgaosTurso(turso as never, {})).toEqual([{ cnpj: '12345678000199', razaoSocial: 'PREFEITURA DE VARGINHA' }])
    expect(await orgaosTurso(turso as never, { ufs: ['RJ'] })).toEqual([])
    expect((await buscarTurso(turso as never, { busca: 'computador' })).data.map((c) => c.sequencialCompra)).toEqual([1])
    // Palavra só nos itens (notebook está no item do edital 3 e no objeto do 1).
    expect((await buscarTurso(turso as never, { busca: 'notebooks' })).totalRegistros).toBe(2)
    expect((await buscarTurso(turso as never, { busca: 'grampeador; limpeza' })).totalRegistros).toBe(2)
    expect((await buscarTurso(turso as never, { busca: 'notebook', excluir: 'secretaria' })).data.map((c) => c.sequencialCompra)).toEqual([3])
    expect((await buscarTurso(turso as never, { uf: 'SP' })).totalRegistros).toBe(1)
    expect((await buscarTurso(turso as never, { ufs: ['SP', 'MG'] })).totalRegistros).toBe(3) // vários estados de uma vez
    expect((await buscarTurso(turso as never, { ufs: ['SP', 'RJ'] })).totalRegistros).toBe(1)
    expect((await buscarTurso(turso as never, { ufs: [], uf: 'SP' })).totalRegistros).toBe(1) // busca antiga, só com uf
    expect((await buscarTurso(turso as never, { excluirSrp: true })).totalRegistros).toBe(2)
    expect((await buscarTurso(turso as never, { minimo: '10000' })).totalRegistros).toBe(1)
    expect((await buscarTurso(turso as never, { tipoItem: 'S' })).data[0].materialOuServico).toBe('S')
    expect((await buscarTurso(turso as never, { itemMinimo: '1000' })).data.map((c) => c.sequencialCompra)).toEqual([3])
    expect((await buscarTurso(turso as never, { exclusivo: true })).totalRegistros).toBe(1)
    expect((await buscarTurso(turso as never, { portais: ['comprasnet'] })).totalRegistros).toBe(0)
    const pag = await buscarTurso(turso as never, {}, 2, 2)
    expect(pag.data).toHaveLength(1); expect(pag.totalPaginas).toBe(2)
    expect(todos.historico).toBe(false)
  })

  it('combina palavras-chave com tipo e condições do mesmo item', async () => {
    const { turso } = await preparar()
    // O nome do órgão também entra na busca por palavra.
    expect((await buscarTurso(turso as never, { busca: 'Varginha' })).totalRegistros).toBe(3)
    expect((await buscarTurso(turso as never, { busca: 'grampeador', itemMinimo: '1000' })).totalRegistros).toBe(0)
    expect((await buscarTurso(turso as never, { busca: 'grampeador', exclusivo: true })).totalRegistros).toBe(0)
    expect((await buscarTurso(turso as never, { busca: 'notebook de 16GB', tipoItem: 'M', itemMinimo: '1000' })).data.map(c => c.sequencialCompra)).toEqual([3])
    // O objeto sugere material, mas os itens confirmados são de serviço.
    turso.db.exec("update editais set tipo_itens='S' where sequencial=3; update itens set tipo='S' where controle='12345678000199-1-000003/2026'")
    expect((await buscarTurso(turso as never, { busca: 'grampeador', tipoItem: 'M' })).totalRegistros).toBe(0)
    expect((await buscarTurso(turso as never, { busca: 'grampeador', tipoItem: 'S' })).totalRegistros).toBe(1)
    turso.db.exec("update editais set tipo_itens='MS' where sequencial=3; update itens set tipo='M' where numero=1")
    expect((await buscarTurso(turso as never, { busca: 'grampeador', tipoItem: 'M' })).totalRegistros).toBe(0)
    expect((await buscarTurso(turso as never, { busca: 'notebook; grampeador', tipoItem: 'M', exclusivo: true })).totalRegistros).toBe(1)
    expect((await buscarTurso(turso as never, { busca: 'notebook', tipoItem: 'M', ufs: ['SP'] })).totalRegistros).toBe(0)
  })

  it('reclassifica os portais e a seleção explícita não inclui portais não selecionados', async () => {
    const { turso } = await preparar()
    const total = (await buscarTurso(turso as never, { ufs: ['MG'] })).totalRegistros
    turso.db.exec("update editais set portal='outros'; delete from coleta_estado where chave in ('portal_rev','portal_rev_cursor')")
    await coletarRodada(turso as never, { prazo: Date.now() - 1, maxConsultas: 0, intervaloMs: 0 })
    // Primeiro os abertos, na rodada seguinte o histórico.
    await coletarRodada(turso as never, { prazo: Date.now() - 1, maxConsultas: 0, intervaloMs: 0 })
    // O link de origem dos editais de teste é do Portal de Compras Públicas.
    expect((await buscarTurso(turso as never, { ufs: ['MG'], portais: ['pcp'] })).totalRegistros).toBe(total)
    expect(await turso.consultar("select valor from coleta_estado where chave='portal_rev'")).toEqual([{ valor: '3' }])
    turso.db.exec("update editais set portal='bbmnet'; delete from cache_busca")
    expect((await buscarTurso(turso as never, { ufs: ['MG'], portais: ['pcp', 'outros'] })).totalRegistros).toBe(0)
    expect((await buscarTurso(turso as never, { ufs: ['MG'], portais: [] })).totalRegistros).toBe(total)
    expect((await buscarTurso(turso as never, { ufs: ['MG'], portais: ['bbmnet'] })).totalRegistros).toBe(total)
    expect((await buscarTurso(turso as never, { ufs: ['MG'], portais: ['outros', 'ammlicita'] })).totalRegistros).toBe(0)
  })

  it('reindexa registros antigos com o órgão, o CNPJ e o número, inclusive documentos compactados', async () => {
    const { turso } = await preparar()
    // Base como a compactação deixou: só o objeto no índice.
    turso.db.exec("update editais_fts set texto='computador'; delete from coleta_estado where chave in ('fts_orgao','fts_orgao_cursor')")
    expect((await buscarTurso(turso as never, { busca: 'Varginha', ufs: ['MG'] })).totalRegistros).toBe(0)
    await coletarRodada(turso as never, { prazo: Date.now() - 1, maxConsultas: 0, intervaloMs: 0 })
    const mg = (await buscarTurso(turso as never, { ufs: ['MG'] })).totalRegistros
    expect(mg).toBeGreaterThan(0)
    expect((await buscarTurso(turso as never, { busca: 'Prefeitura de Varginha', ufs: ['MG'] })).totalRegistros).toBe(mg)
    expect((await buscarTurso(turso as never, { busca: '12345678000199', ufs: ['MG'] })).totalRegistros).toBe(mg)
    expect(await turso.consultar("select valor from coleta_estado where chave='fts_orgao'")).toEqual([{ valor: '1' }])
  })

  it('contagem para no limite e a busca por UF segue o índice que começa pela UF', async () => {
    const { turso } = await preparar()
    const enc = dias(3).toISOString()
    turso.db.exec(`with recursive n(i) as (select 100 union all select i + 1 from n where i < ${100 + LIMITE_CONTAGEM + 50})
      insert into editais(controle,cnpj,ano,sequencial,modalidade,portal,uf,situacao,orgao_cnpj,orgao_nome,encerramento,coletado_em,compra)
      select '12345678000199-1-' || i || '/2026','12345678000199',2026,i,6,'pcp','PR',1,'12345678000199','X','${enc}','x','{"sequencialCompra":' || i || '}' from n`)
    // Cota folgada: conta tudo e pagina até o fim (antes a lista parava em 1.000).
    const r = await buscarTurso(turso as never, {})
    const [{ n: abertos }] = await turso.consultar('select count(*) as n from editais where encerramento >= ?', [new Date().toISOString()]) as { n: number }[]
    expect(abertos).toBeGreaterThan(LIMITE_CONTAGEM)
    expect(r.totalLimitado).toBe(false); expect(r.totalRegistros).toBe(abertos); expect(r.totalPaginas).toBe(Math.ceil(abertos / 20))
    expect((await buscarTurso(turso as never, {}, r.totalPaginas)).data.length).toBe(abertos % 20 || 20)
    // Cota em economia: volta a parar em 1.000.
    expect(limiteContagem('economia')).toBe(LIMITE_CONTAGEM); expect(limiteContagem('normal')).toBeGreaterThan(36_000)
    expect((await buscarTurso(turso as never, { ufs: ['SP'] })).totalRegistros).toBe(1)
    const plano = turso.db.prepare("explain query plan select count(*) from editais e where e.uf = 'AC' and e.encerramento >= '2026'").all() as { detail: string }[]
    expect(plano.map((p) => p.detail).join(' ')).toContain('editais_uf_abertos')
  })

  it('conserva revisão e índice do coletor que gravou primeiro a versão mais recente', async () => {
    const { gravarEditais } = await import('./turso.js')
    const t = tursoLocal()
    await t.prepararEsquema()
    const recente = edital(9910, { objetoCompra: 'Aquisição de notebooks', valorTotalEstimado: 0, dataAtualizacaoGlobal: pncpData(dias(1)) })
    const antiga = edital(9910, { objetoCompra: 'Aquisição de cadeiras', dataAtualizacaoGlobal: pncpData(dias(0)) })
    const concorrente = {
      ...t,
      async transacao(comandos: [string, unknown[]?][]) {
        await gravarEditais(t as never, [recente])
        return t.transacao(comandos)
      },
    }
    const metricas = {}
    expect(await gravarEditais(concorrente as never, [antiga], undefined, metricas)).toBe(0)
    expect(metricas).toMatchObject({ inseridos: 0, atualizados: 0, ignorados: 1 })
    expect(await t.consultar('select valor from editais')).toEqual([{ valor: 0 }])
    expect(await t.consultar('select texto from editais_fts')).toEqual([expect.objectContaining({ texto: expect.stringContaining('notebooks') })])
  })

  it('exclui o prazo vencido hoje e inclui a última noite em Brasília', () => {
    const agora = '2026-12-21T02:31:01.000Z'
    const { onde, args } = montarFiltros({ aberturaDe: '2026-12-20', aberturaAte: '2027-01-03' }, agora)
    expect(onde).toContain('e.encerramento >= ?')
    expect(onde).toContain('e.encerramento < ?')
    expect(args).toContain(agora)
    expect(args).toContain('2027-01-04T03:00:00.000Z')
    expect(args).not.toContain('2026-12-20T03:00:00.000Z')
  })

  it('histórico: data passada traz os encerrados, sem limitar a contagem dos abertos', async () => {
    const { turso } = await preparar()
    const iso = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    // A partir de hoje: só os abertos (o encerrado de hoje cedo não aparece).
    expect((await buscarTurso(turso as never, { aberturaDe: iso(dias(0)), aberturaAte: iso(dias(30)), diasUteis: false })).totalRegistros).toBe(3)
    const passado = await buscarTurso(turso as never, { aberturaDe: iso(dias(-10)), aberturaAte: iso(dias(30)), diasUteis: false })
    expect(passado.historico).toBe(true)
    expect(passado.data.map((c) => c.sequencialCompra)).toEqual([4, 1, 2, 3])
    expect((await buscarTurso(turso as never, { aberturaDe: iso(dias(-10)), aberturaAte: iso(dias(-1)), diasUteis: false, busca: 'cadeira' })).data.map((c) => c.sequencialCompra)).toEqual([4])
    // Por data de publicação: qualquer situação, mais recentes primeiro.
    const pub = await buscarTurso(turso as never, { situacao: 'publicacoes', inicio: iso(dias(-3)), fim: iso(dias(0)) })
    expect(pub.historico).toBe(true); expect(pub.totalRegistros).toBe(4)
    expect(() => montarFiltros({ situacao: 'publicacoes', inicio: '', fim: '' })).toThrow('publicação')
  })

  it('limpeza: tira os itens do encerrado, mantém o edital no histórico e apaga dispensa encerrada', async () => {
    const { turso } = await preparar()
    // O edital 3 (com itens) encerra; uma dispensa encerrada entra por fora (ex.: base antiga).
    turso.db.exec(`update editais set encerramento = '${dias(-3).toISOString()}' where sequencial = 3`)
    turso.db.exec(`insert into editais(controle,cnpj,ano,sequencial,modalidade,portal,uf,orgao_cnpj,orgao_nome,encerramento,coletado_em,compra) values('12345678000199-1-000099/2026','12345678000199',2026,99,8,'pcp','MG','12345678000199','X','${dias(-3).toISOString()}','x','{}')`)
    const feitos = await coletarRodada(turso as never, { fetcher: (async () => new Response(null, { status: 204 })) as never, prazo: Date.now() + 40_000, maxConsultas: 10, intervaloMs: 0 })
    expect(feitos).toContainEqual(expect.objectContaining({ etapa: 'limpeza', editais: 1, itensDe: 1 }))
    expect(await turso.consultar('select itens_completos from editais where sequencial = 3')).toEqual([{ itens_completos: 0 }])
    expect(await turso.consultar('select count(*) n from itens')).toEqual([{ n: 0 }])
    expect(await turso.consultar('select count(*) n from editais where sequencial = 99')).toEqual([{ n: 0 }])
  })

  it('carga do histórico anda do dia mais recente para o mais antigo, sem dispensa', async () => {
    const { turso } = await preparar()
    const urls: string[] = []
    const fetcher = vi.fn(async (url: string) => {
      urls.push(url)
      if (url.includes('/contratacoes/publicacao') && url.includes('codigoModalidadeContratacao=6&')) return new Response(JSON.stringify({ data: [edital(7, { objetoCompra: 'Aquisição de toner', dataEncerramentoProposta: pncpData(dias(-20)), dataPublicacaoPncp: pncpData(dias(-30)) })], totalPaginas: 1 }))
      return new Response(null, { status: 204 })
    })
    const feitos = await coletarRodada(turso as never, { fetcher: fetcher as never, prazo: Date.now() + 40_000, maxConsultas: 60, intervaloMs: 0 })
    const hist = feitos.filter((f: { etapa: string; modalidade?: number; dia?: string }) => f.etapa === 'historico')
    // Todas as modalidades do histórico andam ao mesmo tempo, cada uma com o seu cursor; nunca dispensa e inexigibilidade.
    expect(hist.length).toBeGreaterThan(11)
    expect(new Set(hist.map((h) => h.modalidade)).size).toBe(11)
    expect(hist.every((h) => ![8, 9].includes(Number(h.modalidade)))).toBe(true)
    expect(hist.find((h) => h.modalidade === 6)).toMatchObject({ gravados: 1 })
    // Cada modalidade anda do dia mais recente para o mais antigo.
    const dias6 = hist.filter((h) => h.modalidade === 6).map((h) => h.dia)
    expect([...dias6].sort().reverse()).toEqual(dias6)
    const cursor6 = (await turso.consultar("select valor from coleta_estado where chave = 'historico-6'"))[0].valor
    expect(cursor6).toMatch(/^\d{8}:1:0$/)
    // Resumo para a tela: o dia da modalidade mais atrasada, histórico ainda incompleto.
    const resumo = Object.fromEntries((await turso.consultar("select chave, valor from coleta_estado where chave in ('historico', 'historico_completo_em')")).map((l: { chave: string; valor: string }) => [l.chave, l.valor]))
    expect(resumo.historico).toMatch(/^\d{8}:0:1$/)
    expect(resumo.historico_completo_em).toBe('')
    expect(await turso.consultar('select count(*) n from editais where sequencial = 7')).toEqual([{ n: 1 }])
  })
})

describe('histórico de 3 anos', () => {
  it('retoma do dia em que a carga de 12 meses parou, em todas as modalidades, e deixa de estar completo', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const hoje = new Date('2026-12-10T15:00:00Z') // meio-dia em Brasília: só roda com a varredura parada
    const est = (c: string, v: string) => ["insert or replace into coleta_estado(chave,valor,atualizado_em) values(?,?,datetime('now'))", [c, v]]
    await t.pipeline([
      est('carga', '20261210:13:1'), est('carga_limite', '20991231'), est('carga_completa_em', new Date(hoje.getTime() - 10 * 60_000).toISOString()),
      est('historico', '20251209:4:2'), est('historico_completo_em', '2026-12-09T03:00:00.000Z'),
    ] as never)
    const urls: string[] = []
    const fetcher = vi.fn(async (url: string) => { urls.push(url); return new Response(null, { status: 204 }) })
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, hoje, prazo: Date.now() + 40_000, maxConsultas: 45, intervaloMs: 0 })
    const hist = feitos.filter((f: { etapa: string; dia?: string }) => f.etapa === 'historico') as { dia: string; modalidade: number }[]
    expect(hist.length).toBeGreaterThan(0)
    expect(hist.every((h) => h.dia <= '20251209')).toBe(true)
    expect(hist.filter((h) => h.dia === '20251209').map((h) => h.modalidade).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13])
    const e = Object.fromEntries((await t.consultar('select chave, valor from coleta_estado')).map((l: { chave: string; valor: string }) => [l.chave, l.valor]))
    expect(e.historico_completo_em).toBe('')
    expect(e.historico < '20251209').toBe(true)
  })
})

describe('histórico durante o dia', () => {
  it('anda também com a varredura em andamento, com 1/5 das consultas', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const hoje = new Date('2026-12-18T17:00:00Z') // 14h em Brasília
    const est = (c: string, v: string) => ["insert or replace into coleta_estado(chave,valor,atualizado_em) values(?,?,datetime('now'))", [c, v]]
    await t.pipeline([
      // Varredura em dia (terminou há 2 h) e já recomeçada: não está parada.
      est('carga', '20261218:0:1'), est('carga_limite', '20991231'), est('carga_completa_em', new Date(hoje.getTime() - 2 * 3600_000).toISOString()),
      est('historico', '20251001:0:1'),
    ] as never)
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }))
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, hoje, prazo: Date.now() + 40_000, maxConsultas: 45, intervaloMs: 0 })
    const hist = feitos.filter((f: { etapa: string }) => f.etapa === 'historico')
    expect(hist.length).toBeGreaterThan(0)
    expect(hist.length).toBeLessThanOrEqual(9)
  })
})

describe('histórico: prioridade da modalidade mais atrasada', () => {
  it('as modalidades que já desceram muito esperam o pregão alcançar', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const hoje = new Date('2026-12-19T04:00:00Z') // 1h em Brasília
    const est = (c: string, v: string) => ["insert or replace into coleta_estado(chave,valor,atualizado_em) values(?,?,datetime('now'))", [c, v]]
    await t.pipeline([
      est('carga', '20261219:13:1'), est('carga_limite', '20991231'), est('carga_completa_em', new Date(hoje.getTime() - 10 * 60_000).toISOString()),
      est('historico', '20251002:0:1'), est('historico-6', '20251002:1:0'),
      ...[1, 2, 3, 4, 5, 7, 10, 11, 12, 13].map((m) => est(`historico-${m}`, '20240501:1:0')),
    ] as never)
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }))
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, hoje, prazo: Date.now() + 40_000, maxConsultas: 45, intervaloMs: 0 })
    const hist = feitos.filter((f: { etapa: string }) => f.etapa === 'historico') as { modalidade: number }[]
    expect(hist.length).toBeGreaterThan(5)
    expect(new Set(hist.map((h) => h.modalidade))).toEqual(new Set([6]))
  })
})

describe('histórico: 429 do PNCP', () => {
  it('pausa só o histórico, não a coleta das oportunidades', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const hoje = new Date()
    const est = (c: string, v: string) => ["insert or replace into coleta_estado(chave,valor,atualizado_em) values(?,?,datetime('now'))", [c, v]]
    await t.pipeline([
      est('carga', '20261219:13:1'), est('carga_limite', '20991231'), est('carga_completa_em', new Date(hoje.getTime() - 10 * 60_000).toISOString()),
    ] as never)
    const historico = vi.fn(async () => new Response(null, { status: 429 }))
    // Histórico = publicações de um único dia anterior a hoje (as publicações recentes pedem hoje ou a semana).
    const hojeSP = new Date(hoje.getTime() - 3 * 3600_000).toISOString().slice(0, 10).replaceAll('-', '')
    const doHistorico = (u: string) => { const m = u.match(/publicacao\?dataInicial=(\d{8})&dataFinal=(\d{8})/); return !!m && m[1] === m[2] && m[1] !== hojeSP }
    const fetcher = vi.fn(async (u: string) => (doHistorico(u) ? historico() : new Response(null, { status: 204 })))
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, hoje, prazo: Date.now() + 40_000, maxConsultas: 45, intervaloMs: 0 })
    expect(historico).toHaveBeenCalled()
    expect(feitos).toContainEqual({ etapa: 'historico', pausado: true, global: false })
    expect(await t.consultar("select valor from coleta_estado where chave = 'pausado_ate'")).toEqual([])
    const [{ valor }] = await t.consultar("select valor from coleta_estado where chave = 'historico_pausado_ate'") as { valor: string }[]
    expect(valor > new Date().toISOString()).toBe(true)
    // Na rodada seguinte, o histórico espera e o resto da coleta roda.
    historico.mockClear()
    const seguinte = await coletarRodada(t as never, { fetcher: fetcher as never, hoje, prazo: Date.now() + 40_000, maxConsultas: 45, intervaloMs: 0 })
    expect(historico).not.toHaveBeenCalled()
    expect(seguinte.some((f: { pausado?: unknown }) => typeof f.pausado === 'string')).toBe(false)
  })
})

describe('carga contínua e documentos compactados', () => {
  it('retoma a página pendente do dia anterior sem reiniciar a modalidade', async () => {
    const t=tursoLocal(); await t.prepararEsquema()
    const ontem=new Date(Date.now()-86400_000).toISOString().slice(0,10).replaceAll('-','')
    await t.pipeline([["insert into coleta_estado values('carga',?,datetime('now'))",[`${ontem}:0:7`]], ["insert into coleta_estado values('carga_limite','20991231',datetime('now'))"]])
    const urls:string[]=[]
    await coletarRodada(t as never,{intervaloMs:0,maxConsultas:4,fetcher:(async(url:string)=>{urls.push(url);return new Response(null,{status:204})}) as never})
    // As etapas rodam ao mesmo tempo: a varredura retoma a página 7 da modalidade em que parou.
    expect(urls.find((u)=>u.includes('/contratacoes/proposta?'))).toContain('codigoModalidadeContratacao=6&pagina=7&')
  })
  it('compacta sem perder dados e pesquisa uma base com JSON antigo e gzip', async () => {
    const {compactarBase,compactarCompra,lerCompra,gravarEditais,recontarBase}=await import('./turso.js')
    const t=tursoLocal();await t.prepararEsquema()
    const grande=JSON.stringify(edital(1,{objetoCompra:'Aquisição de computadores '.repeat(100)}))
    const compacto=compactarCompra(grande)
    expect(Buffer.byteLength(compacto)).toBeLessThan(Buffer.byteLength(grande))
    expect(lerCompra(compacto)).toEqual(JSON.parse(grande));expect(lerCompra(grande)).toEqual(JSON.parse(grande))
    await gravarEditais(t as never,[edital(1),edital(2),edital(3)])
    await t.pipeline([['update editais set compra=? where sequencial=1',[JSON.stringify(edital(1))]],['delete from editais where sequencial=2']])
    expect(await compactarBase(t as never)).toBeGreaterThan(0)
    expect((await buscarTurso(t as never,{busca:'material'})).data).toHaveLength(2)
    expect((await recontarBase(t as never)).editais).toBe(2)
  })
  it('o resumo respeita Brasília, valores de fronteira e cobertura parcial de itens', async () => {
    const {gravarEditais,resumoHoje}=await import('./turso.js')
    const t=tursoLocal();await t.prepararEsquema()
    await gravarEditais(t as never,[
      edital(1,{dataPublicacaoPncp:'2026-11-24T23:59:59',valorTotalEstimado:50000}),
      edital(2,{dataPublicacaoPncp:'2026-11-24T00:00:00',valorTotalEstimado:250000,objetoCompra:'Serviço de limpeza predial'}),
      edital(3,{dataPublicacaoPncp:'2026-11-24T11:00:00',valorTotalEstimado:250001,unidadeOrgao:{ufSigla:'SP',municipioNome:'Campinas'}}),
      edital(4,{dataPublicacaoPncp:'2026-11-25T00:00:00',valorTotalEstimado:100}),
      edital(5,{dataPublicacaoPncp:'2026-11-24T10:00:00',valorTotalEstimado:null}),
    ])
    await t.pipeline([['update editais set quantidade_itens=10,itens_completos=1 where sequencial=1']])
    const s=await resumoHoje(t as never,new Date('2026-11-25T02:59:59Z'))
    expect(s).toMatchObject({data:'2026-11-24',editais:4,itens:10,editaisComItens:1,ate50mil:1,ate250mil:1,acima250mil:1,naoDivulgado:1,valorTotal:550001,cargaCompleta:false})
    // Faixas + não divulgados = total do dia; estados em ordem decrescente.
    expect(s.ate50mil+s.ate250mil+s.acima250mil+s.naoDivulgado).toBe(s.editais)
    expect(s.ufs).toHaveLength(27)
    expect(s.ufs.slice(0,2)).toEqual([{uf:'MG',n:3},{uf:'SP',n:1}])
    expect(s.ufs[2]).toEqual({uf:'AC',n:0})
    expect(typeof s.abremHoje).toBe('number')
    // Plano sem pregão eletrônico (todos os editais do teste são modalidade 6): nada entra na conta.
    const semPregao=await resumoHoje(t as never,new Date('2026-11-25T02:59:59Z'),[8])
    expect(semPregao.editais).toBe(0)
    expect(semPregao.ufs).toHaveLength(27)
    expect(semPregao.ufs.every(u=>u.n===0)).toBe(true)
    expect((await resumoHoje(t as never,new Date('2026-11-25T02:59:59Z'),[6,8])).editais).toBe(4)
  })
  it('conta as licitações do dia que combinam com as palavras-chave da empresa', async () => {
    const {gravarEditais,perfilHoje}=await import('./turso.js')
    const t=tursoLocal();await t.prepararEsquema()
    await gravarEditais(t as never,[
      edital(1,{dataPublicacaoPncp:'2026-11-24T10:00:00',objetoCompra:'Serviço de limpeza predial'}),
      edital(2,{dataPublicacaoPncp:'2026-11-24T11:00:00',objetoCompra:'Aquisição de pneus'}),
      edital(3,{dataPublicacaoPncp:'2026-11-23T11:00:00',objetoCompra:'Limpeza urbana'}),
    ])
    const agora=new Date('2026-11-24T20:00:00Z')
    expect(await perfilHoje(t as never,'limpeza',agora)).toEqual({data:'2026-11-24',compativeis:1,limitado:false})
    expect((await perfilHoje(t as never,'limpeza;pneus',agora)).compativeis).toBe(2)
  })
})

describe('ritmo do PNCP', () => {
  it('para no limite de consultas da rodada e pausa quando o PNCP responde 429', async () => {
    const { pncpComLimite } = await import('./turso.js')
    const f = pncpComLimite(vi.fn(async () => new Response('[]')) as never, 2, 0)
    await f('a'); await f('b')
    await expect(f('c')).rejects.toMatchObject({ fim: true })
    const turso = tursoLocal()
    const fetcher = vi.fn(async () => new Response(null, { status: 429 }))
    const feitos = await coletarRodada(turso as never, { fetcher: fetcher as never, intervaloMs: 0 })
    expect(feitos).toContainEqual({ etapa: 'publicacoes-recentes', pausado: true, global: false })
    expect(feitos).toContainEqual({ etapa: 'atualizacao', pausado: true, global: false })
    expect(feitos).toContainEqual({ etapa: 'incrementais', pausado: true })
    expect((await turso.consultar("select valor from coleta_estado where chave = 'pausado_ate'"))[0].valor > new Date().toISOString()).toBe(true)
    expect(await coletarRodada(turso as never, { fetcher: fetcher as never })).toEqual([expect.objectContaining({ pausado: expect.any(String) })])
  })
})

describe('pausas independentes da coleta incremental', () => {
  const estadoSql = "insert or replace into coleta_estado(chave,valor,atualizado_em) values(?,?,datetime('now'))"
  const recorte = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10).replaceAll('-', '')

  it('preserva o cursor e respeita Retry-After nas publicações sem interromper atualizações', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const cursor = `${recorte()}:3::dia`
    await t.pipeline([[estadoSql, ['publicacoes-recentes-6', cursor]]])
    let chamadasPublicacao = 0, rejeitar = true
    const fetcher = async (u: string) => {
      if (u.includes('/contratacoes/publicacao')) {
        chamadasPublicacao++
        if (rejeitar) return new Response(null, { status: 429, headers: {'Retry-After':'480'} })
        return Response.json({data:[edital(910)],totalPaginas:3})
      }
      if (u.includes('/contratacoes/atualizacao') && new URL(u).searchParams.get('codigoModalidadeContratacao')==='8') {
        return Response.json({ data:[edital(911,{modalidadeId:8})], totalPaginas:1 })
      }
      return new Response(null,{status:204})
    }
    const rodada=()=>coletarRodada(t as never,{ fetcher:fetcher as never, somenteIncremental:true, intervaloMs:0 })
    const feitos=await rodada()
    expect(feitos).toContainEqual({etapa:'publicacoes-recentes',pausado:true,global:false})
    expect(feitos).toContainEqual(expect.objectContaining({etapa:'atualizacao',modalidade:8,gravados:1}))
    expect(await t.consultar("select valor from coleta_estado where chave='pausado_ate'")).toEqual([])
    expect(await t.consultar("select valor from coleta_estado where chave='publicacoes-recentes-6'")).toEqual([{valor:cursor}])
    const [{valor}]=await t.consultar("select valor from coleta_estado where chave='publicacoes-recentes_pausado_ate'") as {valor:string}[]
    expect(Date.parse(valor)-Date.now()).toBeGreaterThan(470_000)
    await rodada()
    expect(chamadasPublicacao).toBe(1)
    rejeitar=false
    await t.pipeline([[estadoSql,['publicacoes-recentes_pausado_ate','2000-01-01T00:00:00.000Z']]])
    expect(await rodada()).toContainEqual(expect.objectContaining({etapa:'publicacoes-recentes',modalidade:6,pagina:3,gravados:1}))
    expect(await t.consultar('select sequencial from editais order by sequencial')).toEqual([{sequencial:910},{sequencial:911}])
  })

  it('uma pausa só da atualização não impede que uma publicação oficial entre na base', async () => {
    const t=tursoLocal(); await t.prepararEsquema()
    const fetcher = async (u:string)=> u.includes('/contratacoes/atualizacao')
      ? new Response(null,{status:429}) : Response.json({data:[edital(913)],totalPaginas:1})
    const feitos=await coletarRodada(t as never,{fetcher:fetcher as never,somenteIncremental:true,intervaloMs:0})
    expect(feitos).toContainEqual({etapa:'atualizacao',pausado:true,global:false})
    expect(feitos).toContainEqual(expect.objectContaining({etapa:'publicacoes-recentes',gravados:1}))
    expect(await t.consultar("select valor from coleta_estado where chave='pausado_ate'")).toEqual([])
  })
})

describe('coleta constante (todas as oportunidades, sem esperar o dia seguinte)', () => {
  const diaBr = (ms = 0) => new Date(Date.now() + ms - 3 * 3600_000).toISOString().slice(0, 10).replaceAll('-', '')
  const pagina = (data: unknown[], totalPaginas = 1) => new Response(JSON.stringify({ data, totalPaginas }))
  const devagar = (ms: number) => new Promise((r) => setTimeout(r, ms))

  it('atualizações de pregão e dispensa rodam junto com a varredura, e a varredura lê 3 páginas por vez', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    await t.pipeline([["insert into coleta_estado values('carga',?,datetime('now'))", ['x:0:4:40']], ["insert into coleta_estado values('carga_limite','20991231',datetime('now'))"]])
    const inicio: Record<string, number> = {}
    const fetcher = vi.fn(async (url: string) => {
      inicio[url] = Date.now()
      await devagar(150) // PNCP lento: em sequência, 3 páginas + 4 atualizações levariam mais de 1 s
      if (url.includes('/proposta?')) return pagina(Array.from({ length: 50 }, (_, k) => edital(1000 + Number(/pagina=(\d+)/.exec(url)![1]) * 50 + k)), 40)
      if (url.includes('/atualizacao?') && url.includes('codigoModalidadeContratacao=8&')) return pagina([edital(7, { modalidadeId: 8, objetoCompra: 'Dispensa de toner' })])
      return new Response(null, { status: 204 })
    })
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, intervaloMs: 0, prazo: Date.now() + 60_000 })
    const carga = feitos.filter((x: { etapa: string }) => x.etapa === 'carga').slice(0, 3)
    expect(carga.map((x: { pagina: number }) => x.pagina)).toEqual([4, 5, 6])
    const atual = feitos.filter((x: { etapa: string }) => x.etapa === 'atualizacao').map((x: { modalidade: number }) => x.modalidade)
    expect(atual).toEqual(expect.arrayContaining([6, 8]))
    expect(atual).toHaveLength(4)
    // As páginas da varredura e as atualizações saíram juntas (não uma depois da outra).
    const urls = Object.keys(inicio)
    const p4 = urls.find((u) => u.includes('/proposta?') && u.includes('pagina=4&'))!, d8 = urls.find((u) => u.includes('/atualizacao?') && u.includes('=8&'))!
    expect(Math.abs(inicio[p4] - inicio[d8])).toBeLessThan(100)
    expect(await t.consultar('select count(*) n from editais where sequencial = 7')).toEqual([{ n: 1 }])
    expect((await t.consultar("select valor from coleta_estado where chave = 'carga'"))[0].valor).toMatch(/^x:0:\d+:40$/)
  })

  it('o pedido manual atualiza editais sem varredura, histórico ou limpeza', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    await t.pipeline([["insert into coleta_estado values('carga','x:0:4:40',datetime('now'))"]])
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/atualizacao?') && url.includes('codigoModalidadeContratacao=6&')) return pagina([edital(907)])
      return new Response(null, { status: 204 })
    })
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, intervaloMs: 0, somenteIncremental: true })
    expect(feitos.some((f: { etapa?: string }) => f.etapa === 'atualizacao')).toBe(true)
    expect(fetcher.mock.calls.every(([url]) => /\/contratacoes\/(atualizacao|publicacao)\?/.test(url))).toBe(true)
    expect(await t.consultar('select count(*) n from editais where sequencial = 907')).toEqual([{ n: 1 }])
    expect(await t.consultar("select valor from coleta_estado where chave = 'carga'")).toEqual([{ valor: 'x:0:4:40' }])
  })

  it('registra o fim observado de uma modalidade na janela automática, mas não no pedido manual', async () => {
    const hora = new Date('2026-12-09T13:15:00Z') // 10:15 BRT
    const fetcher = async () => new Response(null, { status: 204 })
    for (const somenteIncremental of [true, false]) {
      const t = tursoLocal(); await t.prepararEsquema()
      await coletarRodada(t as never, { hoje: hora, fetcher: fetcher as never, intervaloMs: 0, somenteIncremental })
      const rodadas = await t.consultar("select valor from coleta_estado where chave = 'rodadas_programadas_v1'")
      if (somenteIncremental) expect(rodadas).toEqual([])
      else expect(JSON.parse(String(rodadas[0]?.valor))).toMatchObject({dia:'20261209',rodadas:{10:{modalidades:expect.arrayContaining([6,8]),concluidaEm:null}}})
    }
  })

  it('a varredura completa recomeça 1 h depois de terminar (não só no dia seguinte)', async () => {
    const rodar = async (terminouHaMin: number) => {
      const t = tursoLocal(); await t.prepararEsquema()
      await t.pipeline([["insert into coleta_estado values('carga',?,datetime('now'))", [`${diaBr()}:13:1:0`]], ["insert into coleta_estado values('carga_limite','20991231',datetime('now'))"],
        ["insert into coleta_estado values('carga_completa_em',?,datetime('now'))", [new Date(Date.now() - terminouHaMin * 60_000).toISOString()]]])
      const urls: string[] = []
      await coletarRodada(t as never, { intervaloMs: 0, fetcher: (async (url: string) => { urls.push(url); return new Response(null, { status: 204 }) }) as never })
      return urls.filter((u) => u.includes('/proposta?'))
    }
    expect(await rodar(30)).toEqual([])
    expect((await rodar(70))[0]).toContain('codigoModalidadeContratacao=6&pagina=1&')
  })

  it('na virada do dia termina as atualizações do dia anterior antes de começar o novo', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const ontem = diaBr(-86400_000), hoje = diaBr()
    await t.pipeline([["insert into coleta_estado values('atualizacao-6',?,datetime('now'))", [`${ontem}:3`]]])
    const urls: string[] = []
    const fetcher = vi.fn(async (url: string) => {
      urls.push(url)
      if (url.includes('/atualizacao?') && url.includes(`dataInicial=${ontem}`) && url.includes('=6&pagina=3&')) return pagina(Array.from({ length: 50 }, (_, k) => edital(100 + k)), 4)
      return new Response(null, { status: 204 })
    })
    await coletarRodada(t as never, { fetcher: fetcher as never, intervaloMs: 0 })
    const seis = urls.filter((u) => u.includes('/atualizacao?') && u.includes('codigoModalidadeContratacao=6&'))
    expect(seis.map((u) => [/dataInicial=(\d+)/.exec(u)![1], Number(/pagina=(\d+)/.exec(u)![1])])).toEqual([[ontem, 3], [ontem, 4], [hoje, 1]])
    expect((await t.consultar("select valor from coleta_estado where chave = 'atualizacao-6'"))[0].valor).toBe(`${hoje}:1`)
  })

  it('cada página do PNCP pode levar mais de 20 s (a espera vai até perto do fim da rodada)', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const spy = vi.spyOn(AbortSignal, 'timeout')
    await coletarRodada(t as never, { fetcher: (async () => new Response(null, { status: 204 })) as never, intervaloMs: 0, prazo: Date.now() + 50_000 })
    const tempos = spy.mock.calls.map((c) => c[0] as number)
    spy.mockRestore()
    expect(Math.max(...tempos)).toBeGreaterThan(40_000)
  })

  it('conexão com o PNCP caída ("fetch failed") é tentada de novo na mesma rodada; a causa aparece no erro', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    await t.pipeline([["insert into coleta_estado values('carga',?,datetime('now'))", ['x:0:4:40']], ["insert into coleta_estado values('carga_limite','20991231',datetime('now'))"]])
    const caiu = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
    const tentativas: Record<string, number> = {}
    const fetcher = vi.fn(async (url: string) => {
      tentativas[url] = (tentativas[url] ?? 0) + 1
      if (url.includes('/proposta?') && url.includes('pagina=4&') && tentativas[url] === 1) throw caiu()
      if (url.includes('/proposta?')) return pagina([edital(5000 + Number(/pagina=(\d+)/.exec(url)![1]))], 40)
      if (url.includes('/atualizacao?') && url.includes('=8&')) throw caiu() // cai sempre
      return new Response(null, { status: 204 })
    })
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, intervaloMs: 0 })
    expect(feitos).toContainEqual(expect.objectContaining({ etapa: 'carga', modalidade: 6, pagina: 4 }))
    expect(feitos).toContainEqual({ etapa: 'atualizacao', erro: 'fetch failed (ECONNRESET)' })
  })
})

describe('endereço /api/oportunidades', () => {
  const resposta = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })
  it('consulta janela de encerramento no handler real mantendo filtros, órgãos e paginação', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
    const t = tursoLocal()
    try {
      await t.prepararEsquema()
      const { gravarEditais } = await import('./turso.js')
      const d = (seq: number, prazo: string, extra: Record<string, unknown> = {}) => edital(seq, {
        dataPublicacaoPncp: '2026-12-20T09:00:00', dataEncerramentoProposta: prazo, dataAtualizacaoGlobal: '2026-12-21T09:00:00', ...extra,
      })
      await gravarEditais(t as never, [
        d(8700, '2026-12-20T23:59:59'), d(8701, '2026-12-21T00:00:00'),
        d(8702, '2026-12-21T09:00:00', { modalidadeId: 8 }),
        d(8703, '2026-12-21T09:01:00', { situacaoCompraId: 4 }),
        d(8704, '2026-12-21T09:02:00', { situacaoCompraId: 3 }),
        d(8705, '2026-12-21T09:03:00', { situacaoCompraId: 2 }),
        d(8706, '2026-12-22T00:00:00', { dataPublicacaoPncp: '2026-12-21T08:00:00' }),
        d(8707, '2026-12-21T09:30:00', { orgaoEntidade: { cnpj: '42000000000199', razaoSocial: 'OUTRO ORGAO' }, linkSistemaOrigem: 'https://www.bll.org.br/processos/teste' }),
        ...Array.from({ length: 20 }, (_, i) => d(8710 + i, '2026-12-21T23:59:59')),
      ])
      let orgSolicitada: string | null = null
      const fetcher = vi.fn(async (url: string, op: {body:string;headers:Record<string,string>}) => {
        if (url.startsWith('https://s-fixture.invalid/')) {
          orgSolicitada = JSON.parse(op.body).p_org
          return Response.json(op.headers.Authorization === 'Bearer janela-negada' ? { 'filtro-publicacao': 'oculto' } : {
            'filtro-publicacao': 'liberado', 'modalidade-6': 'liberado', 'modalidade-8': 'liberado', 'portal-oportunidades-bll': 'oculto',
          })
        }
        expect(url).toBe('https://janela-fixture.turso.io/v2/pipeline')
        const reqs = JSON.parse(op.body).requests as {type:string;stmt:{sql:string;args:{type:string;value:string}[]}}[]
        const comandos = reqs.filter(r => r.type === 'execute').map(({stmt}) => [stmt.sql, stmt.args.map(a => a.type === 'null' ? null : a.type === 'integer' ? Number(a.value) : a.value)] as [string,unknown[]])
        return Response.json({results: await t.pipeline(comandos)})
      })
      const h = criarHandler({env:{SUPABASE_URL:'https://s-fixture.invalid',SUPABASE_ANON_KEY:'anon',TURSO_DATABASE_URL:'libsql://janela-fixture.turso.io',TURSO_AUTH_TOKEN:'sintetico',TURSO_LIMITE_LEITURAS:'1000'},fetcher:fetcher as never,validarSessao:async()=> 'janela-fixture'})
      const org='6524f875-ddf4-4e04-ab39-1c829baf789b'
      const datas={aberturaDe:'2026-12-21',aberturaAte:'2026-12-21'}
      const chamar = async (acao:string, ex:Record<string,unknown>={}, pagina=1, token='janela-fixture')=>{
        const r=resposta()
        await h({method:'POST',headers:{authorization:'Bearer '+token},query:{acao},body:{org,filtros:{...datas,...ex},pagina}},r)
        return r
      }
      const janela={incluirEncerradosNoIntervalo:true}
      const fechado = await chamar('turso-buscar', janela)
      expect(fechado.status).toHaveBeenCalledWith(200)
      expect(orgSolicitada).toBe(org)
      const pg1 = fechado.json.mock.calls[0][0]
      expect(pg1).toMatchObject({criterioPrazo:'janela_encerramento',historico:true,totalRegistros:22,totalPaginas:2})
      expect(pg1.data.slice(0,2).map((c:{sequencialCompra:number})=>c.sequencialCompra)).toEqual([8701,8702])
      expect((await chamar('turso-buscar', janela, 2)).json.mock.calls[0][0].data).toHaveLength(2)
      const aberta=(await chamar('turso-buscar')).json.mock.calls[0][0]
      expect(aberta).toMatchObject({totalRegistros:20,historico:false})
      expect(aberta.criterioPrazo).toBeUndefined()
      const pub=(await chamar('turso-buscar',{...janela,situacao:'publicacoes',inicio:'2026-12-21',fim:'2026-12-21'})).json.mock.calls[0][0]
      expect(pub.criterioPrazo).toBeUndefined()
      expect(pub.data.map((c:{sequencialCompra:number})=>c.sequencialCompra)).toEqual([8706])
      expect((await chamar('turso-orgaos',janela)).json.mock.calls[0][0]).toEqual({
        criterioPrazo:'janela_encerramento', orgaos:[{cnpj:'12345678000199',razaoSocial:'PREFEITURA DE VARGINHA'}],
      })
      expect((await chamar('turso-buscar',{...janela,aberturaDe:'2026-02-31'})).status).toHaveBeenCalledWith(400)
      expect((await chamar('turso-buscar',janela,1,'janela-negada')).status).toHaveBeenCalledWith(403)
      const comDomingo={...janela,aberturaDe:'2026-12-20'}
      expect((await chamar('turso-buscar',comDomingo)).json.mock.calls[0][0].totalRegistros).toBe(23)
      expect((await chamar('turso-buscar',{...comDomingo,diasUteis:true})).json.mock.calls[0][0].totalRegistros).toBe(22)
      const { chavesConsumo, cicloAtual } = await import('./turso-cota.js')
      const chaveCota=chavesConsumo(cicloAtual(new Date(),1).chave).lidas
      t.db.prepare('insert into coleta_estado(chave,valor,atualizado_em) values(?,?,?)').run(chaveCota,'800','2026-12-21')
      t.db.exec(`with recursive n(i) as (select 9000 union all select i+1 from n where i<10050)
        insert into editais(controle,cnpj,ano,sequencial,modalidade,portal,uf,situacao,orgao_cnpj,orgao_nome,encerramento,coletado_em,compra)
        select '12345678000199-1-'||i||'/2026','12345678000199',2026,i,6,'pcp','PR',1,'12345678000199','X','2026-12-21T20:00:00.000Z','x','{"sequencialCompra":'||i||'}' from n`)
      const teto=(await chamar('turso-buscar',{...janela,uf:'PR'})).json.mock.calls[0][0]
      expect(teto).toMatchObject({totalRegistros:LIMITE_CONTAGEM,totalLimitado:true,criterioPrazo:'janela_encerramento'})
    } finally { t.db.close(); vi.useRealTimers() }
  })
  it('entrega a base parcial sem exigir a conclusão da carga ou dos itens',async()=>{
    const fetcher=vi.fn(async(_url:string,op:{body:string})=>{
      if (_url.endsWith('/rpc/modulos_da_org')) return Response.json({})
      const corpo=JSON.parse(op.body)
      return new Response(JSON.stringify({results:corpo.requests.filter((r:{type:string})=>r.type==='execute').map(()=>({type:'ok',response:{type:'execute',result:{cols:[],rows:[]}}}))}))
    })
    const h=criarHandler({env:{SUPABASE_URL:'https://s',SUPABASE_ANON_KEY:'a',TURSO_DATABASE_URL:'libsql://parcial.turso.io',TURSO_AUTH_TOKEN:'t'},fetcher:fetcher as never,validarSessao:async()=> 'parcial'})
    const r=resposta()
    await h({method:'POST',headers:{authorization:'Bearer t'},query:{acao:'turso-buscar'},body:{filtros:{uf:'AM',busca:'material'}}},r)
    expect(r.status).toHaveBeenCalledWith(200)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({catalogo:expect.objectContaining({carga_inicial_concluida:false,aviso:expect.stringContaining('parciais')})}))
    const publico=resposta()
    await h({method:'GET',headers:{},query:{acao:'turso-resumo-hoje'}},publico)
    // O panorama do dia é exclusivo do painel: visitante sem sessão não recebe nada nem gera cache público.
    expect(publico.status).toHaveBeenCalledWith(401)
    expect(publico.setHeader).not.toHaveBeenCalledWith('Cache-Control','public, max-age=60, s-maxage=300')
  })
  it('a coleta exige o token do banco e o endereço antigo continua 410', async () => {
    const h = criarHandler({ env: { SUPABASE_URL: 'https://s', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k' }, fetcher: vi.fn(async () => new Response('false')) as unknown as typeof fetch })
    const r1 = resposta(); await h({ method: 'POST', query: { acao: 'turso-coletar' }, headers: { 'x-coleta': 'a'.repeat(64) } }, r1)
    expect(r1.status).toHaveBeenCalledWith(401)
    const r2 = resposta(); await h({ method: 'GET', query: {}, headers: {} }, r2)
    expect(r2.status).toHaveBeenCalledWith(410)
  })
  it('busca sem Turso configurado manda o app usar o Postgres', async () => {
    const h = criarHandler({ env: { SUPABASE_URL: 'https://s', SUPABASE_ANON_KEY: 'a' }, fetcher: vi.fn() as unknown as typeof fetch, validarSessao: async () => 'u1' })
    const r = resposta(); await h({ method: 'POST', query: { acao: 'turso-buscar' }, headers: { authorization: 'Bearer t' }, body: { filtros: {}, pagina: 1 } }, r)
    expect(r.status).toHaveBeenCalledWith(409)
  })
  it('uma resposta antecipada não deixa validação de sessão solta em segundo plano', async () => {
    const validarSessao = vi.fn(async () => 'sessao-antecipada')
    const h = criarHandler({ env: { SUPABASE_URL: 'https://s', SUPABASE_ANON_KEY: 'a' }, validarSessao })
    const r = resposta()
    await h({ method: 'POST', query: { acao: 'turso-buscar' }, headers: { authorization: 'Bearer antecipada' } }, r)
    expect(r.status).toHaveBeenCalledWith(409)
    expect(validarSessao).not.toHaveBeenCalled()
  })
})

describe('economia de cota no Turso', () => {
  it('falha no índice de busca desfaz a página e permite reprocessar os mesmos registros da fonte', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const { gravarEditais } = await import('./turso.js')
    const quebrarIndice = (comandos: [string, unknown[]?][]) => comandos.map(([sql, args]) =>
      [sql.startsWith('insert into editais_fts') ? 'insert into indice_indisponivel values (?)' : sql, args] as [string, unknown[]?])
    const comFalha = { ...t,
      pipeline: (c: [string, unknown[]?][]) => t.pipeline(quebrarIndice(c)),
      transacao: (c: [string, unknown[]?][]) => t.transacao(quebrarIndice(c)),
    }
    const novos = [edital(9801, { objetoCompra: 'Aquisição de impressoras' }), edital(9802)]
    await expect(gravarEditais(comFalha as never, novos)).rejects.toThrow(/indice_indisponivel/)
    expect(await t.consultar('select controle from editais')).toEqual([])
    expect(await gravarEditais(t as never, novos)).toBe(2)
    expect((await buscarTurso(t as never, { busca: 'impressora' })).data).toHaveLength(1)
    const alterado = edital(9801, { objetoCompra: 'Aquisição de notebooks', dataAtualizacaoGlobal: pncpData(dias(1)) })
    await expect(gravarEditais(comFalha as never, [alterado])).rejects.toThrow(/indice_indisponivel/)
    expect((await buscarTurso(t as never, { busca: 'impressora' })).data).toHaveLength(1)
    expect(await gravarEditais(t as never, [alterado])).toBe(1)
    expect((await buscarTurso(t as never, { busca: 'notebook' })).data).toHaveLength(1)
    expect((await buscarTurso(t as never, { busca: 'impressora' })).data).toHaveLength(0)
  })
  async function preparar() {
    const turso = tursoLocal()
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/contratacoes/proposta') && url.includes('codigoModalidadeContratacao=6&pagina=1')) return new Response(JSON.stringify({ data: [edital(1), edital(3, { objetoCompra: 'Material de consumo' })], totalPaginas: 1 }))
      if (url.includes('/compras/2026/3/itens')) return new Response(JSON.stringify([{ numeroItem: 1, descricao: 'Notebook i5 16GB', materialOuServico: 'M', valorUnitarioEstimado: 4500 }]))
      if (url.includes('/itens?')) return new Response('[]')
      return new Response(null, { status: 204 })
    })
    await coletarRodada(turso as never, { fetcher: fetcher as never, maxConsultas: 60, intervaloMs: 0 })
    return { turso, fetcher }
  }
  const escritas = (turso: ReturnType<typeof tursoLocal>) => (turso.db.prepare('select total_changes() as n').get() as { n: number }).n

  it('data nova no PNCP sem mudança de conteúdo: uma escrita, itens mantidos e só conferidos', async () => {
    const { turso, fetcher } = await preparar()
    const { gravarEditais } = await import('./turso.js')
    const antes = escritas(turso)
    expect(await gravarEditais(turso as never, [edital(3, { objetoCompra: 'Material de consumo', dataAtualizacaoGlobal: pncpData(dias(0)) })])).toBe(1)
    expect(escritas(turso) - antes).toBe(1)
    expect(await turso.consultar("select itens_completos c from editais where sequencial = 3")).toEqual([{ c: 2 }])
    expect(await turso.consultar("select count(*) n from itens")).toEqual([{ n: 1 }]) // a busca por item continua funcionando
    expect((await buscarTurso(turso as never, { itemMinimo: '1000' })).totalRegistros).toBe(1)
    // A conferência acha a mesma lista: só marca como completa, sem apagar e regravar os itens.
    const comandos: string[] = []
    const espiao = { ...turso, pipeline: async (c: [string, unknown[]?][]) => { comandos.push(...c.map(([sql]) => sql)); return turso.pipeline(c) } }
    await coletarRodada(espiao as never, { fetcher: fetcher as never, maxConsultas: 60, intervaloMs: 0 })
    expect(await turso.consultar("select itens_completos c from editais where sequencial = 3")).toEqual([{ c: 1 }])
    expect(comandos.filter((c) => /(insert into|delete from) itens\b/.test(c))).toEqual([])
    // Conteúdo mudou: regrava a linha e o FTS.
    expect(await gravarEditais(turso as never, [edital(3, { objetoCompra: 'Aquisição de impressoras', dataAtualizacaoGlobal: pncpData(dias(1)) })])).toBe(1)
    expect((await buscarTurso(turso as never, { busca: 'impressora' })).totalRegistros).toBe(1)
  })

  it('migra a base antiga: colunas de hash, índices que cobrem os filtros e fila parcial de itens', async () => {
    const turso = tursoLocal()
    turso.db.exec(`create table editais (controle text primary key, cnpj text not null, ano integer not null, sequencial integer not null, modalidade integer not null, portal text not null, uf text not null, situacao integer, srp integer, modo_disputa integer, valor real, orgao_cnpj text not null, orgao_nome text not null, publicacao text, encerramento text, tipo_objeto text, tipo_itens text, dia_util integer not null default 0, itens_completos integer not null default 0, quantidade_itens integer, itens_tentativas integer not null default 0, atualizado_pncp text, coletado_em text not null, compra text not null);
      create index editais_encerramento on editais(encerramento); create index editais_itens_pendentes on editais(itens_completos, encerramento);
      create table coleta_estado (chave text primary key, valor text not null, atualizado_em text not null)`)
    const { migrarOtimizacao } = await import('./turso.js')
    await migrarOtimizacao(turso as never)
    await migrarOtimizacao(turso as never) // de novo: nada quebra
    const cols = (turso.db.prepare('pragma table_info(editais)').all() as { name: string }[]).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['hash', 'itens_hash']))
    const plano = (sql: string) => (turso.db.prepare(`explain query plan ${sql}`).all() as { detail: string }[]).map((p) => p.detail).join(' | ')
    expect(plano("select controle from editais where itens_completos <> 1 and itens_tentativas < 5 and encerramento >= '' and encerramento <= 'z' order by encerramento limit 9")).toContain('editais_fila_itens')
    const filtro = montarFiltros({})
    expect(plano(`select count(*) from editais e where ${filtro.onde.join(' and ')}`.replace(/\?/g, "'x'"))).toContain('COVERING INDEX editais_abertos')
    expect(plano(`select e.compra from editais e where ${filtro.onde.join(' and ')} order by e.encerramento, e.controle limit 20`.replace(/\?/g, "'x'"))).not.toContain('TEMP B-TREE')
  })

  it('contagens da busca ficam no Turso para as outras instâncias', async () => {
    const { turso } = await preparar()
    await buscarTurso(turso as never, { uf: 'MG' })
    expect(await turso.consultar('select count(*) n from cache_busca')).toEqual([{ n: 1 }])
    // "Outra instância" (sem a memória da primeira): lê a contagem guardada em vez de contar.
    const outra = { ...turso, lote: vi.fn(turso.lote) }
    const r = await buscarTurso(outra as never, { uf: 'MG' })
    expect(r.totalRegistros).toBe(2)
    expect(outra.lote).toHaveBeenCalledTimes(1) // sem a segunda ida para contar
  })

  it('cota no fim: a busca manda para o Postgres e a coleta para', async () => {
    const { turso, fetcher } = await preparar()
    const { cicloAtual } = await import('./turso-cota.js')
    const { CotaTurso } = await import('./turso.js')
    const ciclo = cicloAtual(new Date()).chave
    turso.db.prepare("insert or replace into coleta_estado values(?, ?, datetime('now'))").run(`lidas:${ciclo}`, String(2_300_000_000))
    const outra = { ...turso } // instância sem nível em memória
    await expect(buscarTurso(outra as never, { busca: 'qualquer' })).rejects.toBeInstanceOf(CotaTurso)
    turso.db.prepare("insert or replace into coleta_estado values(?, ?, datetime('now'))").run(`lidas:${ciclo}`, String(2_450_000_000))
    fetcher.mockClear()
    expect(await coletarRodada(turso as never, { fetcher: fetcher as never, intervaloMs: 0 })).toEqual([expect.objectContaining({ cota: 'parado' })])
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('medição e níveis da cota', () => {
  it('planos, ciclo de cobrança e níveis', async () => {
    const { configCota, cicloAtual, nivelCota } = await import('./turso-cota.js')
    expect(configCota({})).toMatchObject({ plano: 'developer', leituras: 2_500_000_000, escritas: 25_000_000, diaCiclo: 1 })
    expect(configCota({ TURSO_PLANO: 'Developer', TURSO_CICLO_DIA: '15' })).toMatchObject({ plano: 'developer', leituras: 2_500_000_000, diaCiclo: 15 })
    expect(configCota({ TURSO_PLANO: 'free', TURSO_LIMITE_LEITURAS: '1000' })).toMatchObject({ plano: 'gratis', leituras: 1000 })
    expect(cicloAtual(new Date('2026-11-10T00:00:00Z'), 15).chave).toBe('2026-10-15')
    expect(cicloAtual(new Date('2026-01-03T00:00:00Z'), 5).chave).toBe('2025-12-05')
    const cfg = configCota({ TURSO_PLANO:'gratis' }), agora = new Date('2026-11-16T00:00:00Z') // metade do ciclo
    const n = (lidas: number, escritas = 0) => nivelCota({ 'lidas:2026-11-01': String(lidas), 'escritas:2026-11-01': String(escritas) }, cfg, { agora })
    expect(n(100_000_000).nivel).toBe('normal')
    expect(n(200_000_000).leituras).toBe('normal') // 40% na metade do mês: projeção de 80%
    expect(n(300_000_000).leituras).toBe('economia') // 60% na metade: projeção de 120%
    expect(n(460_000_000).leituras).toBe('critico')
    expect(n(0, 9_800_000)).toMatchObject({ escritasNivel: 'parado', nivel: 'parado', leituras: 'normal' })
  })

  it('o cliente soma as linhas que o Turso informa e grava o total junto do pedido seguinte', async () => {
    const corpos: { requests: { type: string; stmt?: { sql: string; args: { value?: string }[] } }[] }[] = []
    const fetcher = vi.fn(async (_url: string, op: { body: string }) => {
      const corpo = JSON.parse(op.body); corpos.push(corpo)
      return new Response(JSON.stringify({ results: corpo.requests.filter((r: { type: string }) => r.type === 'execute').map(() => ({ type: 'ok', response: { type: 'execute', result: { cols: [], rows: [], rows_read: 70_000, rows_written: 3 } } })) }))
    })
    const t = clienteTurso({ TURSO_DATABASE_URL: 'libsql://medicao-x.turso.io', TURSO_AUTH_TOKEN: 't' }, fetcher as never)!
    await t.pipeline([['select 1']])
    expect(t.pendente()).toEqual({ lidas: 70_000, escritas: 3 })
    await t.pipeline([['select 2']], { descarregar: true })
    const somas = corpos[1].requests.filter((r) => r.stmt?.sql.includes('coleta_estado'))
    expect(somas.map((r) => [r.stmt!.args[0].value?.split(':')[0], r.stmt!.args[1].value])).toEqual([['lidas', '70000'], ['escritas', '3']])
    // O que foi somado sai do pendente; fica só o consumo do próprio pedido (2 comandos de soma + 1 select).
    expect(t.pendente()).toEqual({ lidas: 210_000, escritas: 9 })
  })

  it('busca com a cota no fim responde 409 e o app volta para o Postgres', async () => {
    const { cicloAtual } = await import('./turso-cota.js')
    const ciclo = cicloAtual(new Date()).chave
    const resultados = (sql: string) => sql.includes('coleta_estado')
      ? { cols: [{ name: 'chave' }, { name: 'valor' }], rows: [[{ type: 'text', value: 'carga_completa_em' }, { type: 'text', value: '2026-11-01' }], [{ type: 'text', value: `lidas:${ciclo}` }, { type: 'text', value: '480000000' }]] }
      : { cols: [], rows: [] }
    const fetcher = vi.fn(async (url: string, op: { body: string }) => {
      if (url.endsWith('/rpc/modulos_da_org')) return Response.json({})
      if (url.includes('/v2/pipeline')) {
        const corpo = JSON.parse(op.body)
        return new Response(JSON.stringify({ results: corpo.requests.filter((r: { type: string }) => r.type === 'execute').map((r: { stmt: { sql: string } }) => ({ type: 'ok', response: { type: 'execute', result: resultados(r.stmt.sql) } })) }))
      }
      return new Response('true')
    })
    const h = criarHandler({ env: { SUPABASE_URL: 'https://s', SUPABASE_ANON_KEY: 'a', TURSO_PLANO:'gratis', TURSO_DATABASE_URL: 'libsql://cota-x.turso.io', TURSO_AUTH_TOKEN: 't' }, fetcher: fetcher as unknown as typeof fetch, validarSessao: async () => 'u1' })
    const r = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() }
    await h({ method: 'POST', query: { acao: 'turso-buscar' }, headers: { authorization: 'Bearer t' }, body: { filtros: { uf: 'RJ' }, pagina: 1 } }, r)
    expect(r.status).toHaveBeenCalledWith(409)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'turso_cota' }))
  })
})

describe('banco bloqueado pelo Turso', () => {
  it('reconhece o BLOCKED, para de tentar por 15 min e o app volta para o Postgres', async () => {
    const { BloqueioTurso, bloqueadoAte } = await import('./turso.js')
    const env = { SUPABASE_URL: 'https://s', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', TURSO_DATABASE_URL: 'libsql://bloqueado-x.turso.io', TURSO_AUTH_TOKEN: 't' }
    let chamadasTurso = 0
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('/rpc/modulos_da_org')) return Response.json({})
      if (url.includes('/v2/pipeline')) {
        chamadasTurso++
        return new Response(JSON.stringify({ results: [{ type: 'error', error: { message: 'Operation was blocked: SQL read operations are forbidden (reads limit exceeded)', code: 'BLOCKED' } }] }))
      }
      if (url.endsWith('/turso_coleta_adquirir')) return Response.json({ lease: '48e48f45-f25d-40f0-a1f5-11189e29f115' })
      return new Response('true') // token da coleta confere
    })
    const t = clienteTurso(env, fetcher as never)!
    await expect(t.consultar('select 1')).rejects.toBeInstanceOf(BloqueioTurso)
    expect(bloqueadoAte(env)).not.toBeNull()
    await expect(t.consultar('select 1')).rejects.toBeInstanceOf(BloqueioTurso)
    expect(chamadasTurso).toBe(1) // a segunda nem saiu
    const h = criarHandler({ env, fetcher: fetcher as unknown as typeof fetch, validarSessao: async () => 'u1' })
    const resp = () => ({ setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() })
    const busca = resp(); await h({ method: 'POST', query: { acao: 'turso-buscar' }, headers: { authorization: 'Bearer t' }, body: { filtros: { uf: 'AC' }, pagina: 1 } }, busca)
    expect(busca.status).toHaveBeenCalledWith(409)
    expect(busca.json).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'turso_cota' }))
    const coleta = resp(); await h({ method: 'POST', query: { acao: 'turso-coletar' }, headers: { 'x-coleta': 'a'.repeat(64) } }, coleta)
    expect(coleta.status).toHaveBeenCalledWith(200)
    expect(coleta.json).toHaveBeenCalledWith(expect.objectContaining({ bloqueado: true }))
    expect(chamadasTurso).toBe(1)
  })
})

describe('iminência de deserto do PCP na coleta', () => {
  it('guarda uma página por rodada e devolve os processos abertos sem os cancelados', async () => {
    const turso = tursoLocal()
    const fetcher = vi.fn(async (url: string) => url.includes('portaldecompraspublicas.com.br/processos') ? new Response(PAGINA_PCP) : new Response('{}'))
    await coletarRodada(turso as never, { fetcher, prazo: Date.now() + 40_000, maxConsultas: 0, intervaloMs: 0 })
    expect(fetcher.mock.calls.some(([u]) => String(u).includes('status=4') && String(u).includes('pagina=1'))).toBe(true)
    const r = await iminenciaPCPTurso(turso as never, new Date('2026-12-01T00:00:00Z'))
    expect(r.processos.map((p: { numero: string }) => p.numero)).toEqual(['DE43/2026'])
    // A volta segue para a página 2 na próxima rodada.
    expect((await turso.consultar("select valor from coleta_estado where chave='pcp_cursor'"))[0].valor).toMatch(/\|2$/)
  })
})

describe('reaproveita páginas oficiais sem esconder lacunas', () => {
  const ok = (data: unknown[], totalPaginas = 1) => Response.json({ data, totalPaginas })
  const dataBr = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10).replaceAll('-', '')
  const estadoSql = "insert or replace into coleta_estado(chave,valor,atualizado_em) values(?,?,datetime('now'))"
  const params = (u: string) => new URL(u).searchParams

  it('falha numa modalidade não bloqueia outras e deixa sua página exata para repetir', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const chave = 'publicacoes-recentes-6', salvo = `${dataBr()}:3::dia`
    await t.pipeline([[estadoSql, [chave, salvo]]])
    const visitas: string[] = []
    let erro = true
    const fetcher = async (u: string) => {
      if (!u.includes('/contratacoes/publicacao')) return new Response(null, { status: 204 })
      const p = params(u), m = p.get('codigoModalidadeContratacao')
      visitas.push(`${m}/${p.get('pagina')}`)
      if (m === '6' && erro) return Response.json({ erro: 'fonte sem paginação' })
      return ok([edital(m === '8' ? 803 : 603, { modalidadeId: Number(m) })], Number(p.get('pagina')))
    }
    const rodada = () => coletarRodada(t as never, { fetcher: fetcher as never, somenteIncremental: true, intervaloMs: 0 })
    expect(await rodada()).toContainEqual(expect.objectContaining({ etapa: 'publicacoes-recentes', erro: expect.stringMatching(/paginação inválida/) }))
    expect(await t.consultar("select valor from coleta_estado where chave = ?", [chave])).toEqual([{ valor: salvo }])
    expect(await rodada()).toContainEqual(expect.objectContaining({ etapa: 'publicacoes-recentes', modalidade: 8, gravados: 1 }))
    expect(visitas).toEqual(['6/3', '8/1'])
    erro = false
    await t.pipeline([[estadoSql, ['publicacoes_recentes_vez', '0']]])
    expect(await rodada()).toContainEqual(expect.objectContaining({ etapa: 'publicacoes-recentes', modalidade: 6, pagina: 3, gravados: 1 }))
    expect(visitas.at(-1)).toBe('6/3')
  })

  it('aproveita páginas recebidas da varredura, sem avançar sobre a que falhou nem duplicar na retomada', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    await t.pipeline([[estadoSql, ['carga', `${dataBr()}:0:2:4`]], [estadoSql, ['carga_limite', '20991231']]])
    const procuradas: string[] = []
    let erro = true
    const fetcher = async (u: string) => {
      const p = params(u)
      if (!u.includes('/contratacoes/proposta') || p.get('codigoModalidadeContratacao') !== '6') return new Response(null, { status: 204 })
      const pg = p.get('pagina')!
      procuradas.push(pg)
      return pg === '2' && erro ? new Response(null, { status: 503 }) : ok([edital(400 + Number(pg))], 4)
    }
    const rodada = () => coletarRodada(t as never, { fetcher: fetcher as never, intervaloMs: 0, maxConsultas: 60 })
    expect(await rodada()).toEqual(expect.arrayContaining([
      expect.objectContaining({ etapa: 'carga', erro: 'PNCP 503' }),
      expect.objectContaining({ etapa: 'carga', pagina: 3, gravados: 1, lacunaPendente: 2 }),
      expect.objectContaining({ etapa: 'carga', pagina: 4, gravados: 1, lacunaPendente: 2 }),
    ]))
    expect(await t.consultar("select valor from coleta_estado where chave = 'carga'")).toEqual([{ valor: `${dataBr()}:0:2:4` }])
    expect(await t.consultar('select sequencial from editais order by sequencial')).toEqual([{ sequencial: 403 }, { sequencial: 404 }])
    erro = false
    expect(await rodada()).toContainEqual(expect.objectContaining({ etapa: 'carga', pagina: 4, gravados: 0 }))
    expect(procuradas).toEqual(['2', '3', '4', '2', '3', '4'])
    expect(await t.consultar('select sequencial from editais order by sequencial')).toEqual([{ sequencial: 402 }, { sequencial: 403 }, { sequencial: 404 }])
  })

  it('um 429 em qualquer página do lote pausa a varredura e não reaproveita páginas além da lacuna', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    await t.pipeline([[estadoSql, ['carga', `${dataBr()}:0:2:4`]], [estadoSql, ['carga_limite', '20991231']]])
    const fetcher = async (u: string) => {
      const p = params(u)
      if (!u.includes('/contratacoes/proposta') || p.get('codigoModalidadeContratacao') !== '6') return new Response(null, { status: 204 })
      const pg = Number(p.get('pagina'))
      return pg === 2 ? new Response(null, { status: 503 }) : pg === 4 ? new Response(null, { status: 429 }) : ok([edital(430)], 4)
    }
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, intervaloMs: 0 })
    expect(feitos).toContainEqual({ etapa: 'carga', pausado: true, global: false })
    expect(await t.consultar("select valor from coleta_estado where chave = 'carga'")).toEqual([{ valor: `${dataBr()}:0:2:4` }])
    expect(await t.consultar('select controle from editais')).toEqual([])
    // Só a varredura espera: o resto da coleta (publicações recentes, atualizações) segue na próxima rodada.
    expect(await t.consultar("select valor from coleta_estado where chave = 'pausado_ate'")).toEqual([])
    const [{ valor }] = await t.consultar("select valor from coleta_estado where chave = 'carga_pausado_ate'") as { valor: string }[]
    expect(valor > new Date().toISOString()).toBe(true)
    const proposta: string[] = []
    const seguinte = await coletarRodada(t as never, { fetcher: (async (u: string) => { if (u.includes('/contratacoes/proposta')) proposta.push(u); return new Response(null, { status: 204 }) }) as never, intervaloMs: 0 })
    expect(proposta).toEqual([])
    expect(seguinte.some((f: { etapa?: string }) => f.etapa === 'publicacoes-recentes' || f.etapa === 'atualizacao')).toBe(true)
  })

  it('uma página curta de atualizações não descarta a página seguinte indicada pela fonte', async () => {
    const t = tursoLocal(); await t.prepararEsquema()
    const fetcher = async (u: string) => {
      const p = params(u), pg = Number(p.get('pagina'))
      if (!u.includes('/contratacoes/atualizacao') || p.get('codigoModalidadeContratacao') !== '6') return new Response(null, { status: 204 })
      return ok([edital(900 + pg)], 2)
    }
    const feitos = await coletarRodada(t as never, { fetcher: fetcher as never, somenteIncremental: true, intervaloMs: 0 })
    expect(feitos).toContainEqual(expect.objectContaining({ etapa: 'atualizacao', modalidade: 6, pagina: 2, fimDaLista: true }))
    expect(await t.consultar('select sequencial from editais order by sequencial')).toEqual([{ sequencial: 901 }, { sequencial: 902 }])
  })
})

describe('auditoria de cobertura', () => {
  it('distingue resposta vazia, falha e gravação e conserva o checkpoint após página inválida',async()=>{
    const t=tursoLocal()
    const rodada=(fetcher:()=>Promise<Response>)=>coletarRodada(t as never,{fetcher:fetcher as never,intervaloMs:0,somenteIncremental:true})
    const valor=async(k:string)=>(await t.consultar('select valor from coleta_estado where chave=?',[k]))[0]?.valor
    await rodada(async()=>Response.json({totalPaginas:3,totalRegistros:110,data:[]}))
    expect(await valor('atualizacao-6')).toBeUndefined()
    expect(await valor('ultima_coleta_em')).toBeUndefined()
    expect(JSON.parse(String(await valor('auditoria'))).hoje.falhas).toBeGreaterThan(0)
    await rodada(async()=>new Response(null,{status:204}))
    expect(await valor('ultima_coleta_em')).toBeTruthy()
    expect(JSON.parse(String(await valor('auditoria'))).escrita).toBeNull()
  })

  it('deduplica na página, indexa a versão mais nova e remove suspensas dos abertos',async()=>{
    const t=tursoLocal()
    await t.prepararEsquema()
    const {configCota}=await import('./turso-cota.js')
    Object.assign(t, {cota:configCota({TURSO_LIMITE_LEITURAS:'1000001'})})
    const {gravarEditais}=await import('./turso.js')
    const met={}
    const suspenso=edital(8,{situacaoCompraId:4,dataAtualizacaoGlobal:pncpData(dias(0))})
    await gravarEditais(t as never,[suspenso,edital(8)],undefined,met)
    expect(met).toMatchObject({consultados:2,duplicados:1,inseridos:1})
    expect((await buscarTurso(t as never,{})).data).toHaveLength(0)
    expect(await gravarEditais(t as never,[edital(8)])).toBe(0)
    expect(await gravarEditais(t as never,[edital(8,{dataAtualizacaoGlobal:pncpData(dias(1))})])).toBe(1)
    expect((await buscarTurso(t as never,{})).data).toHaveLength(1)
  })

  it('retoma o mês na página pendente e não sobrescreve uma pausa simultânea',async()=>{
    const {novoReparo,proximoReparo,comandoReparo}=await import('./auditoria-coleta.js')
    const t=tursoLocal()
    await t.prepararEsquema()
    const em='2026-12-20T15:00:00Z'
    expect(novoReparo('2026-13',6,[6],new Date(em))).toBeNull()
    const inicio=novoReparo('2026-11',6,[6],new Date(em))
    const falha=proximoReparo(inicio,null,em)
    expect(falha).toMatchObject({dia:'20261130',pagina:1,falhas:1})
    const pg2=proximoReparo(falha,{de:2,gravados:3},em)
    expect(pg2).toMatchObject({dia:'20261130',pagina:2,falhas:0})
    const pg3=proximoReparo(pg2,{de:2,gravados:1},em)
    expect(pg3).toMatchObject({dia:'20261129',pagina:1,gravados:4})
    await t.pipeline([["insert into coleta_estado values('reparo',?,?)",[JSON.stringify({...pg2,estado:'pausado'}),em]]])
    await t.pipeline([comandoReparo(JSON.stringify(pg2),pg3) as [string, unknown[]]])
    expect(String((await t.consultar("select valor from coleta_estado where chave='reparo'"))[0].valor)).toContain('pausado')
  })
})

describe('piloto regional de publicações com o coletor real', () => {
  const agora = new Date()
  const hora = new Date(agora)
  hora.setUTCMinutes(0,0,0)
  const ufEdital = (seq:number, uf:string, modalidade:number, extra: Record<string, unknown> = {}) => edital(seq, {
    unidadeOrgao:{ufSigla:uf,municipioNome:'Unidade sintética'}, modalidadeId:modalidade, modalidadeNome:'Modalidade sintética',
    dataPublicacaoPncp:pncpData(agora),dataAtualizacaoGlobal:pncpData(agora), ...extra,
  })
  const paginaPncp = (itens: unknown[], numeroPagina=1, totalPaginas=1) =>
    Response.json({ data:itens, totalRegistros:itens.length, numeroPagina, totalPaginas })
  const rodar = (t: ReturnType<typeof tursoLocal>, fetcher: (u:string)=>Promise<Response>, op: Record<string, unknown>={}) =>
    coletarRodada(t as never, { fetcher:fetcher as never, intervaloMs:0, somenteIncremental:true, maxConsultas:40,
      prazo:Date.now()+50_000, hoje:hora, ...op })
  const vazio=()=>new Response(null,{status:204})
  const rotaRegional=(u:string)=>u.includes('/contratacoes/publicacao')&&new URL(u).searchParams.has('uf')
  it('default off: não toca URL regional, cursor ou configuração', async ()=>{
    const t=tursoLocal(), urls:string[]=[]
    await rodar(t,async u=>{urls.push(u);return vazio()})
    expect(urls.filter(rotaRegional)).toEqual([])
    expect(t.db.prepare("select chave from coleta_estado where chave like 'publicacoes-regionais-%'").all()).toEqual([])
  })
  it('recupera RO quando o país não tem a linha, sem consulta nacional adicional, FTS e dedup canônico', async ()=>{
    const t=tursoLocal(), urls:string[]=[]
    // A regra vigente usa situação e prazo final, não abertura de propostas.
    const presente=ufEdital(701,'RO',8,{linkSistemaOrigem:'https://compras.gov.br/fixture',dataAberturaProposta:pncpData(dias(2))})
    const vencido=ufEdital(702,'RO',8,{dataEncerramentoProposta:'2025-12-21T13:00:00'})
    const cancelado=ufEdital(703,'RO',8,{situacaoCompraId:4})
    const f=async(u:string)=>{urls.push(u);return rotaRegional(u)?paginaPncp([presente,presente,vencido,cancelado]):vazio()}
    const feitos=await rodar(t,f,{ufsRegionais:'RO'})
    expect(urls.filter(rotaRegional)).toHaveLength(1)
    expect(urls.filter(u=>u.includes('/contratacoes/publicacao'))).toHaveLength(1)
    expect(feitos.find(x=>x.etapa==='publicacoes-regionais')).toMatchObject({uf:'RO',modalidade:8,editais:4,vigentes:2,gravados:1,duplicados:1})
    expect(t.db.prepare('select controle,portal from editais').all()).toEqual([{controle:presente.numeroControlePNCP,portal:'comprasnet'}])
    expect(t.db.prepare('select count(*) n from editais_fts').get()).toEqual({n:1})
    expect(t.db.prepare("select valor from coleta_estado where chave='publicacoes_recentes_vez'").get()).toBeUndefined()
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+60_000)})
    expect(urls.filter(rotaRegional)).toHaveLength(1)
    expect(urls.filter(u=>u.includes('/contratacoes/publicacao'))).toHaveLength(2)
    // A mesma oportunidade entra depois no nacional: não duplica nem recria o FTS.
    await rodar(t,async u=>u.includes('/contratacoes/atualizacao')&&u.includes('codigoModalidadeContratacao=8')?paginaPncp([presente]):vazio(),
      {ufsRegionais:'RO',hoje:new Date(+hora+120_000)})
    expect(t.db.prepare('select count(*) n from editais').get()).toEqual({n:1})
    expect(t.db.prepare('select count(*) n from editais_fts').get()).toEqual({n:1})
  })
  it('gira duas UFs e duas modalidades, sem confundir Comprasnet e PCP',async ()=>{
    const t=tursoLocal(), pares:string[]=[]
    const f=async(u:string)=>{
      if(!rotaRegional(u)) return vazio()
      const p=new URL(u).searchParams,uf=p.get('uf')!, m=Number(p.get('codigoModalidadeContratacao'))
      pares.push(uf+':'+m)
      return paginaPncp([ufEdital(710+pares.length,uf,m,{linkSistemaOrigem:uf==='RO'?'https://compras.gov.br/x':'https://www.portaldecompraspublicas.com.br/x'})])
    }
    for (let k=0;k<4;k++) {
      await rodar(t,f,{ufsRegionais:'RO,PA',hoje:new Date(+hora+k*4*60_000)})
      await rodar(t,f,{ufsRegionais:'RO,PA',hoje:new Date(+hora+(k*4+1)*60_000)})
    }
    expect(pares).toEqual(['RO:8','RO:6','PA:8','PA:6'])
    expect(t.db.prepare('select uf,portal,count(*) n from editais group by uf,portal order by uf').all()).toEqual([
      {uf:'PA',portal:'pcp',n:2},{uf:'RO',portal:'comprasnet',n:2},
    ])
  })
  it('páginas regionais avançam separadas, nacional recebe vez e cauda menor rebobina sem apagar',async ()=>{
    const t=tursoLocal(), lidas:string[]=[]
    let encurtou=false
    const f=async(u:string)=>{
      if(!rotaRegional(u)) return vazio()
      const p=new URL(u).searchParams, m=Number(p.get('codigoModalidadeContratacao')),pg=Number(p.get('pagina'))
      lidas.push(m+':'+pg)
      if(m===8 && pg===2 && encurtou) return Response.json({data:[],totalRegistros:1,numeroPagina:2,totalPaginas:1})
      return paginaPncp([ufEdital(760+m,'RO',m)],pg,m===8?2:1)
    }
    await rodar(t,f,{ufsRegionais:'RO',hoje:hora})
    // Mesmo após o intervalo, o piloto cede uma publicação nacional inteira.
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+4*60_000)})
    expect(lidas).toEqual(['8:1'])
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+5*60_000)})
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+6*60_000)})
    encurtou=true
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+9*60_000)})
    expect(lidas).toEqual(['8:1','6:1','8:2'])
    expect(String((t.db.prepare("select valor from coleta_estado where chave='publicacoes-regionais-RO-8'").get() as {valor:string}).valor).endsWith(':1:0')).toBe(true)
    expect(t.db.prepare('select count(*) n from editais').get()).toEqual({n:2})
  })
  it('resposta fora da UF não grava nem avança o cursor; 429 aplica a pausa da rota existente',async ()=>{
    const t=tursoLocal()
    const primeira=await rodar(t,async u=>rotaRegional(u)?paginaPncp([ufEdital(741,'PA',8)]):vazio(),{ufsRegionais:'RO'})
    expect(primeira.some(x=>x.etapa==='publicacoes-recentes'&&x.erro?.includes('fora do escopo'))).toBe(true)
    expect(t.db.prepare('select count(*) n from editais').get()).toEqual({n:0})
    expect(t.db.prepare("select valor from coleta_estado where chave='publicacoes-regionais-RO-8'").get()).toBeUndefined()
    let tentativas=0
    const f=async(u:string)=>{if(!rotaRegional(u))return vazio();tentativas++;return new Response(null,{status:429,headers:{'Retry-After':'999'}})}
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+5*60_000)})
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+6*60_000)})
    await rodar(t,f,{ufsRegionais:'RO',hoje:new Date(+hora+12*60_000)})
    expect(tentativas).toBe(1)
    expect(t.db.prepare("select valor from coleta_estado where chave='publicacoes-recentes_pausado_ate'").get()).toBeDefined()
    expect(t.db.prepare('select count(*) n from editais').get()).toEqual({n:0})
  })

  it('HTTP 204 regional não muda cursor nacional nem indica cauda/cobertura',async ()=>{
    const t=tursoLocal()
    await t.prepararEsquema()
    const antes='20261221:53::dia'
    t.db.prepare("insert into coleta_estado(chave,valor,atualizado_em) values(?,?,?)").run('publicacoes-recentes-8',antes,agora.toISOString())
    const feitos=await rodar(t,async()=>vazio(),{ufsRegionais:'RO'})
    expect(feitos.find(x=>x.etapa==='publicacoes-regionais')).toMatchObject({cauda:false,editais:0,gravados:0})
    expect(t.db.prepare("select valor from coleta_estado where chave='publicacoes-recentes-8'").get()).toEqual({valor:antes})
    expect(t.db.prepare("select valor from coleta_estado where chave='publicacoes_recentes_vez'").get()).toBeUndefined()
  })

  it('endpoint autenticado usa o mesmo lease, rodarColeta real e confirma depois do reparo',async ()=>{
    const t=tursoLocal(), ordem:string[]=[]
    const presente=ufEdital(799,'RO',8)
    const f=async(u:string)=>{
      if(u.endsWith('/rpc/turso_conferir_token')){ordem.push('autenticou');return Response.json(true)}
      if(u.endsWith('/rpc/turso_coleta_adquirir')){ordem.push('reservou');return Response.json({lease:'12345678-1234-1234-1234-123456789abc'})}
      if(u.endsWith('/rpc/turso_coleta_concluir')) {
        expect(t.db.prepare('select count(*) n from editais').get()).toEqual({n:1})
        ordem.push('confirmou');return Response.json(true)
      }
      if(rotaRegional(u)){ordem.push('regional');return paginaPncp([presente])}
      return vazio()
    }
    const h=criarHandler({
      env:{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture',
        TURSO_DATABASE_URL:'libsql://fixture.turso.io',TURSO_AUTH_TOKEN:'fixture',TURSO_PUBLICACOES_REGIONAIS_UFS:'RO'},
      fetcher:f as never,
      rodarColeta:async (_t,op)=>rodar(t,op.fetcher as never,op),
      rodarMercados:async()=>({}),
    })
    const res={setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn().mockReturnThis()}
    await h({method:'POST',query:{acao:'turso-coletar'},headers:{'x-coleta':'a'.repeat(64)}},res)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(ordem).toEqual(['autenticou','reservou','regional','confirmou'])
  })
})
