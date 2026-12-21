import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { pesquisarCentralCatalogo } from '../server/centralCatalogo.mjs'
import { db } from './consultora-banco-teste.mjs'

test('o catálogo reaplica o plano e a autorização do turno sem depender da Consultora', async () => {
  const org = randomUUID(), empresa = randomUUID(), usuario = randomUUID()
  const token = 'a'.repeat(64), ator = 'b'.repeat(64), grupo = '112233445566@g.us'
  const q = (sql, params) => db.query(sql, params)
  try {
    await q('insert into auth.users (id, email) values ($1,$2)', [usuario, `${usuario}@example.invalid`])
    await q("insert into public.organizations (id, nome, plano) values ($1, 'Teste', 'trial')", [org])
    await q("insert into public.memberships (org_id, user_id, papel) values ($1,$2,'owner')", [org, usuario])
    await q("insert into public.empresas (id, org_id, cnpj, razao_social) values ($1,$2,'12345678000190','Teste')", [empresa, org])
    await q("insert into public.whatsapp_grupos (org_id, grupo_jid, status) values ($1,$2,'criado')", [org, grupo])
    await db.exec("insert into licitaflow_central.limite_plano (plano, ferramenta) values ('trial','oportunidades'), ('trial','certidoes') on conflict do nothing")
    await db.exec("update public.plataforma_modulos set estado='liberado' where id='oportunidades'")
    await q(`insert into public.plataforma_modulos (id, estado, orgs_teste)
      values ('portal-oportunidades-caixa','teste',array[$1::uuid])
      on conflict (id) do update set estado='teste', orgs_teste=excluded.orgs_teste`, [org])
    const { rows: [assistente] } = await q(`insert into licitaflow_central.assistentes
      (org_id, empresa_id, nome, status, ferramentas) values ($1,$2,'Central','ativo',array['oportunidades','certidoes']) returning id`, [org, empresa])
    const { rows: [conector] } = await q(`insert into licitaflow_central.conectores
      (assistente_id, org_id, empresa_id, instancia, grupo, segredo_sha256, expira_em)
      values ($1,$2,$3,'fixture',$4,sha256(convert_to($5,'UTF8')),now()+interval '1 hour') returning id`, [assistente.id, org, empresa, grupo, token])
    await q(`insert into licitaflow_central.participantes (conector_id, user_id, identificador_hash, ferramentas)
      values ($1,$2,$3,array['oportunidades'])`, [conector.id, usuario, ator])
    const { rows: [turno] } = await q("select public.central_abrir_turno($1,'evento_catalogo',$2,'fixture',$3) as dados", [token, ator, grupo])
    const interacao = turno.dados.interacao
    const ler = (chave, id) => db.transaction(async tx => {
      await tx.exec('set local role service_role')
      const { rows: [r] } = await tx.query('select public.central_portais_catalogo($1,$2) as estados', [chave, id])
      return r.estados
    })
    assert.equal(await ler(token, interacao), null)
    await q("select public.central_selar_leituras($1,$2,array['oportunidades'],'leitura')", [token, interacao])
    assert.equal((await ler(token, interacao))['portal-oportunidades-caixa'], 'liberado')
    assert.equal(await ler('c'.repeat(64), interacao), null)
    assert.equal(await ler(token, randomUUID()), null)
    await q("update public.plataforma_modulos set orgs_teste='{}', planos='{}' where id='portal-oportunidades-caixa'")
    assert.equal((await ler(token, interacao))['portal-oportunidades-caixa'], 'oculto')
    await q('update licitaflow_central.participantes set revogado_em=now() where conector_id=$1', [conector.id])
    assert.equal(await ler(token, interacao), null)
    await assert.rejects(pesquisarCentralCatalogo({ interacao, chamar: () => ler(token, interacao),
      fetcher: () => assert.fail('consulta externa sem autorização') }), /catalogo_acesso_indisponivel/)
    const { rows: [acl] } = await db.query(`select has_function_privilege('anon','public.central_portais_catalogo(text,uuid)','execute') anon,
      has_function_privilege('authenticated','public.central_portais_catalogo(text,uuid)','execute') cliente`)
    assert.deepEqual(acl, { anon: false, cliente: false })

    const painelDisponivel = id => db.transaction(async tx => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('request.jwt.sub',$1,true)", [id])
      const { rows: [r] } = await tx.query('select public.central_painel_disponivel($1) as disponivel', [empresa])
      return r.disponivel
    })
    assert.equal(await painelDisponivel(usuario), false)
    await q(`insert into licitaflow_central.leituras_privadas
      (assistente_id,org_id,empresa_id,user_id,ferramenta,autorizado) values ($1,$2,$3,$4,'certidoes',true)`, [assistente.id, org, empresa, usuario])
    assert.equal(await painelDisponivel(usuario), true)
    assert.equal(await painelDisponivel(randomUUID()), false)
    await q('update licitaflow_central.leituras_privadas set autorizado=false where assistente_id=$1 and user_id=$2', [assistente.id, usuario])
    assert.equal(await painelDisponivel(usuario), false)
  } finally {
    await db.close()
  }
})
