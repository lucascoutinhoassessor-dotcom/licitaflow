import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'

export const db = new PGlite()
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema public, auth, storage to authenticated, anon, service_role;`)
for (const f of readdirSync('supabase/migrations').filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))


export async function prepararBanco(grupo,dono,usuario,exemplos=false,{consultoraLegada=false}={}){
 const org=randomUUID(),uid=randomUUID(),empresa=randomUUID(),chave=createHash('sha256').update(randomUUID()).digest('hex')
 const q=async(sql,params=[])=> (await db.query(sql,params)).rows
 await q("insert into auth.users(id,email) values($1,$2)",[uid,uid+"@example.invalid"])
 await q("select set_config('request.jwt.sub',$1,false)",[uid])
 await q("insert into public.organizations(id,nome) values($1,'Homologação')",[org])
 await q("insert into public.memberships(org_id,user_id,papel) values($1,$2,'owner')",[org,uid])
 await q("update public.profiles set nome='Cliente',telefone=$1 where id=$2",[usuario,uid])
 await q("insert into public.empresas(id,org_id,cnpj,razao_social) values($1,$2,'12345678000190','Homologação')",[empresa,org])
 await q("update public.whatsapp_config set ativo=true,url='https://example.invalid',chave_cifrada='local',instancia='licitaforce',numero_conectado=$1",[dono])
 await q("insert into public.whatsapp_grupos(org_id,grupo_jid,status) values($1,$2,'criado')",[org,grupo])
 await q("insert into public.consultora_ponte(assinatura) values($1) on conflict(id) do update set assinatura=excluded.assinatura",[createHash('sha256').update(chave).digest('hex')])
 // O piloto individual usa o esquema legado publicado. Não carrega nem emula migrações experimentais.
 if(consultoraLegada) await q("insert into public.consultora_grupos(org_id,grupo,ativa,limite) values($1,$2,true,60)",[org,grupo])
 else await q("insert into public.consultora_grupos(org_id,grupo,ativa,modo,nome,mercado,internos,executar,financeiro,limite) values($1,$2,true,'inteligente','Lia',true,$3,$3,$3,60)",[org,grupo,exemplos])
 const chamar=async(path,op={})=>{
   const url=new URL(path,'https://example.invalid')
   const nome=url.pathname.split('/').at(-1)
   const dados=JSON.parse(op.body||'{}')
   const valores=[]
   const campo=k=>{if(!/^[a-z_]+$/.test(k))throw Error('Campo inválido');return k}
   const valor=v=>{valores.push(v);return '$'+valores.length}
   if(url.pathname.includes('/rpc/')){
     if(nome!=='ia_gemini_liberado'&&!/^(consultora|central|master_central|master_salvar)_[a-z_]+$/.test(nome))throw Error('RPC inválido')
     const args=Object.entries(dados).map(([k,v])=>campo(k)+'=>'+valor(['p_dados','p_usuarios','p_uso'].includes(k)&&v!=null?JSON.stringify(v):v))
     return (await q('select public.'+nome+'('+args.join(',')+') r',valores))[0].r
   }
   const table='public.'+campo(nome)
   const where=[]
   for(const [k,v] of url.searchParams){
     if(v.startsWith('in.('))where.push(campo(k)+' in ('+v.slice(4,-1).split(',').map(valor).join(',')+')')
     if(v==='is.true')where.push(campo(k)+' is true')
     if(v.startsWith('eq.')||v.startsWith('gte.'))where.push(campo(k)+(v.startsWith('gte.')?'>=':'=')+valor(v==='eq.true'?true:v.slice(v.indexOf('.')+1)))
   }
   for(const [k,v] of url.searchParams){
     const m=/^(neq|gt)\.(.*)$/.exec(v);if(m)where.push(campo(k)+(m[1]==='gt'?'>':'<>')+valor(m[2]))
   }
   const ordem=(url.searchParams.get('order')||'').split(',').filter(Boolean).map(o=>{const [k,...d]=o.split('.');return campo(k)+(d.includes('desc')?' desc':'')+(d.includes('nullslast')?' nulls last':'')}).join(',')
   const cond=where.length?' where '+where.join(' and '):''
   if(op.method==='PATCH'){
     const set=Object.entries(dados).map(([k,v])=>campo(k)+'='+valor(k==='memoria'?JSON.stringify(v):v))
     return q('update '+table+' set '+set.join(',')+cond,valores)
   }
   if(op.method==='POST'){
     return q('insert into '+table+'('+Object.keys(dados).map(campo).join(',')+') values('+Object.values(dados).map(valor).join(',')+') on conflict '+(url.searchParams.get('on_conflict')&&/merge-duplicates/.test(op.headers?.Prefer??'')?'('+campo(url.searchParams.get('on_conflict'))+') do update set '+Object.keys(dados).map(k=>campo(k)+'=excluded.'+k).join(','):'do nothing'),valores)
   }
   return q('select * from '+table+cond+(ordem?' order by '+ordem:'')+' limit '+Number(url.searchParams.get('limit')||20),valores)
 }
 return {org,empresa,uid,chave,chamar,q,obterChave:async()=>null}
}
