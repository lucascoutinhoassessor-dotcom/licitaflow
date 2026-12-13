import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it, vi } from 'vitest'
import { criarHandler, resultadoDaColetaManual } from './oportunidades.js'

describe('coleta manual da base de editais', () => {
  it('só o master registra e despacha, deduplica e libera o lease somente com a emissão correta', async () => {
    const db = new PGlite()
    try {
      await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema auth; create schema cron; create schema net; create schema licitaflow_turso;
        create function auth.uid() returns uuid language sql stable as $$
          select nullif(current_setting('test.uid', true),'')::uuid $$;
        create function public.is_platform_admin() returns boolean language sql stable as $$
          select coalesce(current_setting('test.master', true)='true',false) $$;
        create table cron.job(jobname text primary key, active boolean);
        insert into cron.job values ('licitaflow-turso-coleta',true);
        create function public.turso_coleta_ativa() returns boolean language sql stable as $$ select true $$;
        create table licitaflow_turso.config(id boolean, ativo boolean, url text, token text);
        insert into licitaflow_turso.config values(true,true,'https://coleta.example.invalid','token-ficticio');
        create table licitaflow_turso.teste_despachos(escopo text);
        create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) returns bigint language plpgsql as $$
          begin insert into licitaflow_turso.teste_despachos values(headers->>'x-coleta-escopo'); return 1; end $$;
      `)
      await db.exec(readFileSync('supabase/migrations/20261209190000_coleta_manual_editais.sql', 'utf8'))
      const chamar = async (f: string, params: unknown[] = []) =>
        (await db.query<{ r: any }>(`select public.${f} as r`, params)).rows[0].r
      const master = `set role authenticated; set test.uid='7338705c-473e-4662-849b-6e945534ae16'; set test.master='true';`
      await db.exec("set role authenticated; set test.uid='7338705c-473e-4662-849b-6e945534ae16';")
      await expect(chamar('admin_coleta_editais_pedir()')).rejects.toThrow(/restrito/)
      await expect(chamar('turso_coleta_adquirir()')).rejects.toThrow(/permission denied/)
      await db.exec(master)
      expect(await chamar('admin_coleta_editais_status()')).toEqual({ pedido: null })
      const primeiro = await chamar('admin_coleta_editais_pedir()')
      expect(primeiro).toMatchObject({ acao: 'agendada', pedido: expect.any(String), disparo: true })
      expect(await chamar('admin_coleta_editais_pedir()')).toEqual({ acao: 'ja_na_fila' })
      expect(await chamar('admin_coleta_editais_status()')).toMatchObject({ pedido: { estado: 'na_fila', iniciado_em: null, concluido_em: null } })
      await db.exec('reset role;')
      expect((await db.query('select escopo from licitaflow_turso.teste_despachos')).rows).toEqual([{ escopo: 'editais' }])
      await db.exec('set role service_role;')
      await expect(chamar('admin_coleta_editais_pedir()')).rejects.toThrow(/permission denied/)
      const aberto = await chamar('turso_coleta_adquirir()')
      expect(aberto).toMatchObject({ pedido: primeiro.pedido, lease: expect.any(String) })
      expect(await chamar('turso_coleta_adquirir()')).toEqual({ ocupado: true })
      expect(await chamar('turso_coleta_concluir($1,$2,$3,$4)', ['33ce657b-b6fa-4cbf-bfef-a4876d19a5f5', 'concluida', null, 2])).toBe(false)
      expect(await chamar('turso_coleta_concluir($1,$2,$3,$4)', [aberto.lease, 'na_fila', 'cota', 0])).toBe(true)
      const nova = await chamar('turso_coleta_adquirir()')
      expect(nova.pedido).toBe(primeiro.pedido)
      expect(nova.lease).not.toBe(aberto.lease)
      expect(await chamar('turso_coleta_concluir($1,$2,$3,$4)', [aberto.lease, 'concluida', null, 2])).toBe(false)
      expect(await chamar('turso_coleta_concluir($1,$2,$3,$4)', [nova.lease, 'concluida', null, 2])).toBe(true)
      await db.exec('reset role; ' + master)
      expect(await chamar('admin_coleta_editais_status()')).toMatchObject({ pedido: { estado: 'concluida', gravados: 2 } })
      expect((await chamar('admin_coleta_editais_status()')).pedido).not.toHaveProperty('solicitado_por')
      expect(await chamar('admin_coleta_editais_pedir()')).toMatchObject({ acao: 'aguarde' })
      await db.exec("reset role; update licitaflow_turso.coleta_manual set solicitado_em=now()-interval '6 min'; set role service_role;")
      const cronSemPedido = await chamar('turso_coleta_adquirir()')
      expect(cronSemPedido.pedido).toBeNull()
      await db.exec('reset role; ' + master)
      const emEspera = await chamar('admin_coleta_editais_pedir()')
      expect(emEspera).toMatchObject({ acao: 'agendada', disparo: false })
      await db.exec('reset role;')
      expect((await db.query('select escopo from licitaflow_turso.teste_despachos')).rows).toEqual([{ escopo: 'editais' }])
      await db.exec('set role service_role;')
      expect(await chamar('turso_coleta_concluir($1,$2,$3,$4)', [cronSemPedido.lease, 'concluida', null, 0])).toBe(true)
      expect((await chamar('turso_coleta_adquirir()')).pedido).toBe(emEspera.pedido)
      await db.exec("reset role; update cron.job set active=false; " + master)
      expect(await chamar('admin_coleta_editais_pedir()')).toEqual({ acao: 'desativada' })
      await db.exec('reset role; select licitaflow_turso.disparar();')
      expect((await db.query('select escopo from licitaflow_turso.teste_despachos order by escopo nulls last')).rows).toEqual([{ escopo: 'editais' }, { escopo: null }])
    } finally { await db.close() }
  }, 20_000)

  it('a entrada do cron respeita a concessão e confirma o resultado real sem chamar redes externas no teste', async () => {
    const lease = '48e48f45-f25d-40f0-a1f5-11189e29f115'
    let ocupado = true
    let pedido: string | null = null
    let respondeu = false
    let confirma = true
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('turso_conferir_token')) return Response.json(true)
      if (url.endsWith('turso_coleta_adquirir')) return Response.json(ocupado ? { ocupado: true } : { lease, pedido })
      if (url.endsWith('turso_coleta_concluir')) {
        expect(respondeu).toBe(false) // Vercel pode encerrar a execução após enviar o JSON.
        return Response.json(confirma)
      }
      throw new Error('Não deve chamar rede.')
    })
    const rodarColeta = vi.fn(async () => [{ etapa: 'atualizacao', pagina: 1, gravados: 2 }])
    const rodarMercados = vi.fn(async () => ({}))
    const handler = criarHandler({
      env: { SUPABASE_URL: 'https://banco.example', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'servico', TURSO_DATABASE_URL: 'libsql://coleta.example', TURSO_AUTH_TOKEN: 'dev' },
      rodarColeta, rodarMercados, fetcher: fetcher as unknown as typeof fetch,
    })
    const req = { method: 'POST', query: { acao: 'turso-coletar' }, headers: { 'x-coleta': 'a'.repeat(64) } }
    const res = { setHeader: vi.fn(() => { respondeu = false }), status: vi.fn().mockReturnThis(), json: vi.fn(() => { respondeu = true }) }
    await handler(req, res)
    expect(res.json).toHaveBeenCalledWith({ ocupado: true })
    expect(rodarColeta).not.toHaveBeenCalled()
    expect(rodarMercados).not.toHaveBeenCalled()
    ocupado = false
    await handler(req, res)
    expect(rodarColeta).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(/turso_coleta_concluir$/), expect.objectContaining({
      body: expect.stringContaining('"p_estado":"concluida"'),
    }))
    const reqManual = { ...req, headers: { ...req.headers, 'x-coleta-escopo': 'editais' } }
    await handler(reqManual, res)
    expect(res.json).toHaveBeenCalledWith({ semPedido: true })
    expect(rodarColeta).toHaveBeenCalledTimes(1)
    pedido = 'pendente-do-master'
    await handler(reqManual, res)
    expect(rodarMercados).toHaveBeenCalledTimes(1) // automático, nunca por disparo manual
    expect(rodarColeta).toHaveBeenCalledTimes(2)
    expect(rodarColeta).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({ somenteIncremental: false }))
    expect(rodarColeta).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ somenteIncremental: true }))
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('turso_coleta_concluir'))).toHaveLength(3)
    confirma = false
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await handler(reqManual, res)
      expect(aviso).toHaveBeenCalledWith(expect.stringContaining('confirmação'))
      expect(res.status).toHaveBeenLastCalledWith(503)
    } finally { aviso.mockRestore() }

  })

  it('pausas, limites e respostas parciais não são anunciados como concluídos', () => {
    expect(resultadoDaColetaManual([{ cota: 'parado' }])).toMatchObject({ p_estado: 'na_fila', p_motivo: 'cota' })
    expect(resultadoDaColetaManual([{ pausado: 'amanhã' }])).toMatchObject({ p_estado: 'na_fila', p_motivo: 'pausa' })
    expect(resultadoDaColetaManual([{ etapa: 'atualizacao', erro: 'fonte' }])).toMatchObject({ p_estado: 'na_fila', p_motivo: 'fonte' })
    expect(resultadoDaColetaManual([{ etapa: 'atualizacao', erro: 'fonte' }, { etapa: 'publicacoes-recentes', pagina: 1, gravados: 4 }])).toMatchObject({ p_estado: 'parcial', p_gravados: 4 })
    expect(resultadoDaColetaManual([{ etapa: 'atualizacao', pagina: 1, gravados: 0 }])).toMatchObject({ p_estado: 'concluida', p_gravados: 0 })
  })
})
