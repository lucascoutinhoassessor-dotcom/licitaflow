import { createClient } from '@supabase/supabase-js'
import { consultarComLimite } from './conexao'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** true quando as variáveis do Supabase não foram configuradas (mostra tela de configuração). */
export const supabaseNaoConfigurado = !url || !anonKey

/**
 * Repasse pelo próprio domínio (/sb, rewrite do vercel.json e proxy do vite.config.ts): no Inspecionar do
 * navegador as chamadas aparecem como licitaforce.com.br/sb/... e não como o endereço do Supabase.
 * O cliente continua criado com a URL real para manter o nome da sessão salva (ninguém é deslogado) e
 * o tempo real (WebSocket), que a Vercel não repassa. Envio grande recusado pelo repasse (413) vai direto.
 */
const origemSupabase = url?.replace(/\/+$/, '')
const repassar = typeof window !== 'undefined' && !!origemSupabase && /^https?:$/.test(window.location.protocol)
function fetchPeloDominio(entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const alvo = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url
  if (!repassar || !alvo.startsWith(`${origemSupabase}/`) || typeof entrada !== 'string' && !(entrada instanceof URL)) return fetch(entrada, init)
  const local = `${window.location.origin}/sb${alvo.slice(origemSupabase!.length)}`
  return fetch(local, init).then(r => (r.status === 413 ? fetch(alvo, init) : r))
}

/** Endereço público do Storage (imagem, som) pelo próprio domínio: /sb/storage/... em vez do endereço do Supabase. */
export function enderecoPeloDominio(endereco: string): string {
  return repassar && endereco.startsWith(`${origemSupabase}/`) ? `/sb${endereco.slice(origemSupabase!.length)}` : endereco
}

export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'sem-chave', {
  global: {
    // Limita login e dados: uma consulta pendurada não pode prender a abertura do app.
    fetch: (input, init) => /\/(auth|rest)\/v1\//.test(String(input))
      ? consultarComLimite(signal => fetchPeloDominio(input, { ...init, signal }), init?.signal ?? undefined)
      : fetchPeloDominio(input, init),
  },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})

/** Conteúdo público não pode aguardar a renovação ou a trava da sessão do usuário. */
export const supabasePublico = createClient(url ?? 'http://localhost:54321', anonKey ?? 'sem-chave', {
  global: { fetch: fetchPeloDominio },
  auth: {
    storageKey: 'lf-conteudo-publico',
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
})

/** Login encerrado no servidor (saiu em outro aparelho, sessão revogada ou expirada) com o token ainda guardado no navegador. */
export const SESSAO_ENCERRADA = /session_id claim in JWT does not exist|session[ _]not[ _]found|invalid JWT|JWT expired|refresh token|sess[aã]o (expirou|encerrada)|Entre na sua conta/i
const MSG_SESSAO = 'Sua sessão foi encerrada. Entre novamente para continuar.'

/**
 * fetch para as funções /api com o token do usuário. Se o servidor recusar a sessão (401/403 de sessão),
 * renova o token uma vez e repete; se nem a renovação funcionar, encerra o login local e pede para entrar de novo.
 */
export async function fetchComSessao(url: string, init: RequestInit = {}): Promise<Response> {
  const enviar = (token: string) => fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } })
  const { data } = await supabase.auth.getSession()
  if (data.session) {
    const r = await enviar(data.session.access_token)
    if (r.status !== 401 && r.status !== 403) return r
    const corpo = await r.clone().json().catch(() => ({})) as { error?: string }
    if (r.status === 403 && !SESSAO_ENCERRADA.test(corpo.error ?? '')) return r
  }
  const { data: novo, error } = await supabase.auth.refreshSession()
  if (error || !novo.session) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    throw new Error(MSG_SESSAO)
  }
  return enviar(novo.session.access_token)
}

/** Converte erros do Supabase/Postgres em mensagens legíveis em português. */
export function mensagemErro(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? String(e)
  const mapa: Record<string, string> = {
    'Invalid login credentials': 'E-mail ou senha incorretos.',
    'Email not confirmed': 'Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.',
    'User already registered': 'Já existe uma conta com este e-mail.',
    'Password should be at least 6 characters': 'A senha precisa ter pelo menos 8 caracteres.',
    'duplicate key value violates unique constraint "empresas_org_id_cnpj_key"': 'Esta empresa (CNPJ) já está cadastrada.',
    'new row violates row-level security policy': 'Você não tem permissão para esta ação.',
  }
  for (const [k, v] of Object.entries(mapa)) if (msg.includes(k)) return v
  if (/session_id claim in JWT does not exist|session[ _]not[ _]found|JWT expired|invalid JWT/i.test(msg)) return MSG_SESSAO
  if (/rate limit/i.test(msg)) return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'
  if (/upstream|timeout|timed? ?out|schema cache/i.test(msg) || (e as { name?: string })?.name === 'TimeoutError') return 'O servidor está demorando para responder. Tente de novo em instantes.'
  if (/fetch|network/i.test(msg)) return 'Falha de conexão. Verifique sua internet.'
  // Supabase lento ou fora do ar (504/AuthRetryableFetchError): o corpo vem vazio e a mensagem vira "{}".
  const erro = e as { name?: string; status?: number }
  if (!msg.trim() || /^\s*(\{\s*\}|\[object Object\]|undefined|null)\s*$/.test(msg) || erro?.name === 'AuthRetryableFetchError' || (erro?.status ?? 0) >= 500) {
    return 'O servidor está demorando para responder. Tente de novo em instantes.'
  }
  return msg
}

/** Consulta do banco que voltou vazia (função antiga ou atualização do banco pela metade): vira erro com "Tentar de novo", não tela quebrada. */
export function semDados(): Error {
  return new Error('O banco não devolveu os dados desta tela. Confira Master → Saúde do sistema.')
}
