import {describe,it,expect,vi} from 'vitest'
import {criarHandler} from './oportunidades.js'
const env={SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'publica',SUPABASE_SERVICE_ROLE_KEY:'somente-servidor',TURSO_DATABASE_URL:'https://test.turso.io',TURSO_AUTH_TOKEN:'servidor'}
const res=()=>{const r={setHeader:vi.fn(),status:vi.fn(),json:vi.fn()};r.status.mockReturnValue(r);return r}
describe('autorização de mercados antes da base privada',()=>{
 it('recusa organização ou módulo sem contrato antes de consultar o Turso',async()=>{const f=vi.fn(async(_url:string)=>Response.json({message:'negado'},{status:403}));const h=criarHandler({env,fetcher:f as never,validarSessao:async()=> 'u1'});const r=res();await h({method:'POST',headers:{authorization:'Bearer usuario-a'},query:{acao:'turso-mercado'},body:{org:'11111111-1111-1111-1111-111111111111',modulo:'imoveis',origem:'anuncios'}},r);expect(r.status).toHaveBeenCalledWith(403);expect(f).toHaveBeenCalledTimes(1);expect(f.mock.calls[0][0]).toContain('mercado_contexto')})
 it('recusa usuário sem sessão antes de conferir o contrato',async()=>{const f=vi.fn();const r=res();await criarHandler({env,fetcher:f as never,validarSessao:async()=>null})({method:'POST',headers:{authorization:'Bearer invalido'},query:{acao:'turso-mercado'},body:{org:'11111111-1111-1111-1111-111111111111',modulo:'imoveis'}},r);expect(r.status).toHaveBeenCalledWith(401);expect(f).not.toHaveBeenCalled()})
 it('usuário comum não consulta a prévia de anúncios do master',async()=>{
  const f=vi.fn(async()=>Response.json(false)),r=res()
  await criarHandler({env,fetcher:f as never,validarSessao:async()=>'u1'})({method:'POST',headers:{authorization:'Bearer usuario'},query:{acao:'turso-mercado-admin'},body:{modulo:'imoveis',origem:'anuncios'}},r)
  expect(r.status).toHaveBeenCalledWith(403);expect(f).toHaveBeenCalledTimes(1);expect(f.mock.calls[0][0]).toContain('is_platform_admin')
 })
 it('prévia administrativa exige sessão válida',async()=>{
  const f=vi.fn(),r=res()
  await criarHandler({env,fetcher:f as never,validarSessao:async()=>null})({method:'POST',headers:{authorization:'Bearer invalido'},query:{acao:'turso-mercado-admin'},body:{modulo:'imoveis'}},r)
  expect(r.status).toHaveBeenCalledWith(401);expect(f).not.toHaveBeenCalled()
 })

})
