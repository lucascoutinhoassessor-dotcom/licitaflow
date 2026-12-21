import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { PORTAIS, portalDe } from '../server/turso-regras.js'

const velho = readFileSync('supabase/migrations/20261117035403_indice_oportunidades.sql','utf8')
const novo = readFileSync('supabase/migrations/20261221030111_alinhar_portais_busca.sql','utf8')
const db = new PGlite()
try {
  await db.exec('create schema licitaflow_coleta')
  for (const re of [/create function public\.oportunidades_normalizar[\s\S]+?\$\$;/, /create table licitaflow_coleta\.portais[^;]+;/, /create function licitaflow_coleta\.portal\([\s\S]+?\$\$;/]) {
    await db.exec(velho.match(re)[0])
  }
  await db.exec(velho.match(/insert into licitaflow_coleta\.portais values[^;]+;/g).join('\n'))
  const caminho = process.argv[2]
  const amostra = caminho ? JSON.parse(readFileSync(caminho,'utf8')).recortes.flatMap(r=>r.itens) : [
    { id:'teste1', origem:'http://www.comprasnet.gov.br/consulta', publicador:'Prefeitura', porto:'comprasnet' },
    { id:'teste2', origem:'https://www.licitardigital.com.br', publicador:'Prefeitura', porto:'licitardigital' },
    { id:'teste3', origem:'https://www.pregaobanrisul.com.br', publicador:'Procergs', porto:'banrisul' },
  ]
  const unicos = [...new Map(amostra.map(c=>[c.id,c])).values()]
  const compras = unicos.map(c=>({ linkSistemaOrigem:c.origem, usuarioNome:c.publicador, id:c.id }))
  const medir = async () => (await db.query(
    'select j->>\'id\' id, licitaflow_coleta.portal(j) portal from jsonb_array_elements($1::jsonb) j',
    [JSON.stringify(compras)]
  )).rows
  const esperado = new Map(compras.map(c=>[c.id,portalDe(c)]))
  const divergencias = (linhas)=>linhas.filter(l=>l.portal!==esperado.get(l.id))
  const antes = divergencias(await medir())
  await db.exec(novo)
  const depois = divergencias(await medir())
  assert.deepEqual(depois,[])
  const ids = (await db.query("select id from licitaflow_coleta.portais order by id")).rows.map(x=>x.id)
  assert.deepEqual(ids,[...PORTAIS.map(p=>p[0]),'outros'].sort())
  const versoes = async () => (await db.query("select id, xmin::text as versao from licitaflow_coleta.portais order by id")).rows
  const versao = await versoes()
  await db.exec(novo)
  assert.deepEqual(await versoes(),versao)
  console.log(JSON.stringify({total:unicos.length, divergenciasAntes:antes.length, divergenciasDepois:depois.length, portais:ids.length}))
} finally {
  await db.close()
}
