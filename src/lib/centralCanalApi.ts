import { supabase } from '@/lib/supabase'

async function chamar<T>(corpo: object): Promise<T> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta')
  const r = await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` }, body: JSON.stringify(corpo) })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(json.error || 'Não foi possível concluir agora')
  return json as T
}

export const configurarCanalCentral = (org:string,empresa:string,ativa:boolean,usuarios:{id:string;ferramentas:string[];chat:boolean}[]) =>
  chamar<{ok:true}>({acao:'wpp_central_canal',org,empresa,ativa,usuarios})
export const perguntarCentral=(empresa:string,pergunta:string)=>chamar<{texto:string;assunto?:string;filtro?:string}>({acao:'central-chat',empresa,pergunta,evento:crypto.randomUUID()})
