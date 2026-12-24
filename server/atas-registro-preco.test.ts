import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buscarAtas, coletarAtas, linhaAta } from './atas-registro-preco.js'
import { ESQUEMA } from './turso.js'
import { criarHandler } from './oportunidades.js'
import { tursoLocal } from './turso-local.fixture'

const agora = new Date('2026-12-24T15:00:00Z')
const ata = (n: number, extra = {}) => ({
  numeroControlePNCPAta: `12345678000199-1-000001/2026-${String(n).padStart(6, '0')}`, numeroControlePNCPCompra: '12345678000199-1-000001/2026', numeroAtaRegistroPreco: String(n), anoAta: 2026,
  cancelado: false, vigenciaInicio: '2026-12-01', vigenciaFim: '2027-12-01', dataPublicacaoPncp: '2026-12-02', objetoContratacao: `Aquisição de notebooks ${n}`,
  cnpjOrgao: '12345678000199', nomeOrgao: 'MUNICIPIO DE VARGINHA', nomeUnidadeOrgao: 'Secretaria', possibilidadeAdesao: true, ...extra,
})
const pagina = (data: unknown[], totalPaginas = 1) => new Response(JSON.stringify({ data, totalPaginas, totalRegistros: data.length }))
const min = (n: number) => new Date(agora.getTime() + n * 60_000)

describe('atas de registro de preço', () => {
  let t: ReturnType<typeof tursoLocal>
  const estado = async (chave: string) => (await t.consultar('select valor from coleta_estado where chave = ?', [chave]))[0]?.valor
  beforeEach(async () => { t = tursoLocal(); await t.pipeline(ESQUEMA.map((s: string) => [s] as [string])) })

  it('recusa ata sem identificação e entende a adesão não informada', () => {
    expect(linhaAta({ numeroControlePNCPAta: 'x' })).toBeNull()
    expect(linhaAta(ata(1, { possibilidadeAdesao: null }))?.adesao).toBeNull()
  })
  it('lê as novidades, depois a carga; canceladas, vencidas e com fim absurdo não entram', async () => {
    const urls: string[] = []
    const fetcher = vi.fn(async (u: string) => { urls.push(u); return u.includes('/atualizacao') ? pagina([ata(1), ata(2, { cancelado: true }), ata(3, { vigenciaFim: '7203-07-27' }), ata(4, { vigenciaFim: '2026-12-23' })]) : pagina([ata(5)], 2) })
    expect(await coletarAtas(t, { fetcher, agora })).toMatchObject({ etapa: 'novidades', gravadas: 1 })
    expect(await coletarAtas(t, { fetcher, agora: min(1) })).toMatchObject({ etapa: 'carga', pagina: 1, de: 2, gravadas: 1 })
    expect(await estado('atas_rp_carga')).toBe('2026-12-24|2')
    const r = await buscarAtas(t, { busca: 'notebook' }, 1, { agora })
    expect(r).toMatchObject({ total: 2, cargaCompleta: false, cargaPercentual: 50 })
    // Passados 15 minutos, relê o dia.
    await coletarAtas(t, { fetcher, agora: min(16) })
    expect(urls.map((u) => u.includes('/atualizacao'))).toEqual([true, false, true])
  })
  it('na virada, relê o dia anterior por inteiro antes de seguir', async () => {
    const dias: string[] = []
    const fetcher = async (u: string) => { dias.push(new URL(u).searchParams.get('dataInicial')!); return pagina([]).clone() }
    const vazia = async (u: string) => { await fetcher(u); return new Response(null, { status: 204 }) }
    await coletarAtas(t, { fetcher: vazia, agora })
    for (const m of [24 * 60, 24 * 60 + 1]) await coletarAtas(t, { fetcher: vazia, agora: min(m) })
    expect(dias).toEqual(['20261224', '20261224', '20261225'])
  })
  it('atualiza a que mudou e tira a que foi cancelada, inclusive da busca por palavra', async () => {
    let lista = [ata(1), ata(2)]
    const fetcher = async () => pagina(lista)
    await coletarAtas(t, { fetcher, agora })
    lista = [ata(1, { objetoContratacao: 'Aquisição de cadeiras' }), ata(2, { cancelado: true })]
    expect(await coletarAtas(t, { fetcher, agora: min(20) })).toMatchObject({ gravadas: 1, removidas: 1 })
    expect((await buscarAtas(t, { busca: 'notebook' }, 1, { agora })).total).toBe(0)
    expect((await buscarAtas(t, { busca: 'cadeira' }, 1, { agora })).total).toBe(1)
  })
  it('429 pausa e página inválida não avança o cursor', async () => {
    expect(await coletarAtas(t, { fetcher: async () => new Response('{}'), agora })).toHaveProperty('erro')
    expect(await estado('atas_rp_dia')).toBeUndefined()
    await coletarAtas(t, { fetcher: async () => new Response('', { status: 429 }), agora })
    expect(await coletarAtas(t, { fetcher: async () => { throw new Error('não deveria consultar') }, agora: min(1) })).toEqual({ pausado: true })
  })
  it('com a cota apertada mantém as novidades e segura a carga', async () => {
    t.db.exec("insert into coleta_estado values('escritas:2026-12-01','23000000','x')")
    const fetcher = vi.fn(async () => pagina([ata(1)]))
    expect(await coletarAtas(t, { fetcher, agora })).toMatchObject({ etapa: 'novidades', gravadas: 1 })
    expect(await coletarAtas(t, { fetcher, agora: min(1) })).toMatchObject({ carga: 'espera' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('UF vem do edital de origem; filtra por estado, adesão e vencimento', async () => {
    t.db.exec("insert into editais(controle,cnpj,ano,sequencial,modalidade,portal,uf,orgao_cnpj,orgao_nome,coletado_em,compra) values('12345678000199-1-000001/2026','12345678000199',2026,1,6,'pcp','MG','12345678000199','M','x','{}')")
    await coletarAtas(t, { fetcher: async () => pagina([ata(1), ata(2, { possibilidadeAdesao: false, vigenciaFim: '2027-01-10' })]), agora })
    const total = async (f: object) => (await buscarAtas(t, f, 1, { agora })).total
    expect(await total({ ufs: ['MG'] })).toBe(2)
    expect(await total({ ufs: ['SP'] })).toBe(0)
    expect(await total({ adesao: true })).toBe(1)
    expect(await total({ venceEm: 30 })).toBe(1)
    expect((await buscarAtas(t, { ordem: 'vencimento' }, 1, { agora })).atas[0].fim).toBe('2027-01-10')
    await expect(buscarAtas(t, { venceEm: -1 })).rejects.toThrow('Filtros')
  })
  it('antes da primeira rodada devolve vazio, e o endereço exige a liberação', async () => {
    expect(await buscarAtas(t, {}, 1, { agora })).toMatchObject({ atas: [], total: 0 })
    const chamar = async (token: string, estados: object) => {
      const res = { codigo: 0, corpo: null as unknown, setHeader() {}, status(c: number) { this.codigo = c; return this }, json(c: unknown) { this.corpo = c; return this } }
      const fetcher = async (u: string) => new Response(JSON.stringify(u.includes('modulos_da_org') ? estados : { results: Array(3).fill({ type: 'ok', response: { type: 'execute', result: { cols: [], rows: [] } } }) }))
      const h = criarHandler({ fetcher: fetcher as never, validarSessao: async () => 'u1', env: { SUPABASE_URL: 'https://s', SUPABASE_ANON_KEY: 'a', TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: 't' } as never })
      await h({ method: 'POST', query: { acao: 'turso-atas-registro' }, headers: { authorization: `Bearer ${token}` }, body: { filtros: {} } } as never, res as never)
      return res.codigo
    }
    expect(await chamar('a', {})).toBe(403)
    expect(await chamar('b', { 'recurso-atas-registro-preco': 'liberado' })).toBe(200)
  })
})
