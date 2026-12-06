import { supabase } from './supabase'

/** Intervalo mínimo entre avisos de um mesmo aparelho (o servidor também tem o próprio freio). */
export const INTERVALO_AVISO_MS = 10 * 60_000
const CODIGOS = new Set(['PGRST205', 'PGRST202', 'PGRST204', '42P01', '42883', '42703'])

/**
 * Erro de "não existe no banco": tabela, função ou coluna que o app usa e que o banco de produção ainda não tem
 * (migração não aplicada). Não confunde com sessão expirada ("session_id claim in JWT does not exist").
 */
export function ehFaltaNoBanco(e: unknown): boolean {
  const { code, message } = (e ?? {}) as { code?: string; message?: string }
  if (code && CODIGOS.has(code)) return true
  const m = String(message ?? '')
  return /could not find the (table|function|.* column)|relation "[^"]+" does not exist|(function|column) [\w."]+(\([^)]*\))? does not exist/i.test(m) && !/jwt|session/i.test(m)
}

let ultimoAviso = -Infinity

/**
 * Avisa o servidor (Master → Saúde do sistema). Com a correção automática ligada no master, o servidor aplica a
 * migração que falta e devolve corrigido = true; aí a tela consulta de novo.
 */
export async function avisarFaltaNoBanco(e: unknown, aoCorrigir?: () => void, agora = Date.now()): Promise<boolean> {
  if (!ehFaltaNoBanco(e) || agora - ultimoAviso < INTERVALO_AVISO_MS) return false
  ultimoAviso = agora
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return false
    const r = await fetch('/api/usuarios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ acao: 'saude_falta', objeto: String((e as { message?: string })?.message ?? '').slice(0, 300) }),
    })
    const corpo = (await r.json().catch(() => null)) as { corrigido?: boolean } | null
    if (r.ok && corpo?.corrigido) { aoCorrigir?.(); return true }
  } catch { /* sem rede: o próximo erro avisa de novo */ }
  return false
}

export function _zerarAviso() { ultimoAviso = -Infinity }
