import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { iniciarSessao } from '@/lib/iniciarSessao'
import { FalhaAcesso } from '@/components/FalhaAcesso'
import { toast } from 'sonner'
import { confirmarSaidaDaSessao } from '@/lib/saidaCliente'
import { aoRetomarAcesso } from '@/lib/retomarAcesso'
import { cancelarAppNativo, registrarAppNativo } from '@/lib/appNativo'

interface AuthCtx {
  session: Session | null
  user: User | null
  carregando: boolean
  /** true quando o usuário chegou pelo link de recuperação de senha */
  recuperandoSenha: boolean
  sair: () => Promise<boolean>
}

const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const saidaPendente = useRef<Promise<boolean> | null>(null)
  const ultimoUsuario = useRef<string | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [recuperandoSenha, setRecuperandoSenha] = useState(false)
  const [erro, setErro] = useState(false)
  const [tentativa, setTentativa] = useState(0)

  useEffect(() => {
    setErro(false)
    setCarregando(true)
    return iniciarSessao(supabase.auth, (s, evento) => {
      const id = s?.user.id ?? null
      if (ultimoUsuario.current !== id) {
        qc.clear()
        if (ultimoUsuario.current) {
          try { for(const k of Object.keys(localStorage)) if(k.startsWith('lf-pdf-pendentes:'))localStorage.removeItem(k) } catch { /* armazenamento indisponível */ }
          try { localStorage.removeItem('lf-org'); localStorage.removeItem('lf-empresa') } catch { /* armazenamento indisponível */ }
        }
        ultimoUsuario.current = id
        setRecuperandoSenha(false)
      }
      setSession(s)
      setCarregando(false)
      setErro(false)
      if (evento === 'PASSWORD_RECOVERY') setRecuperandoSenha(true)
      if (evento === 'USER_UPDATED' || evento === 'SIGNED_OUT') setRecuperandoSenha(false)
    }, () => { setErro(true); setCarregando(false) })
  }, [qc, tentativa])

  useEffect(() => {
    if (!erro) return
    return aoRetomarAcesso(() => setTentativa(n => n + 1))
  }, [erro])

  // App LicitaForce para Android: registra o aparelho na conta para receber os avisos como notificação.
  const usuarioId = session?.user.id ?? null
  const acesso = session?.access_token ?? null
  useEffect(() => {
    if (!usuarioId || !acesso) return
    const registrar = () => { void registrarAppNativo(usuarioId, acesso).catch(() => undefined) }
    registrar()
    window.addEventListener('lf-app-token', registrar)
    return () => window.removeEventListener('lf-app-token', registrar)
  }, [usuarioId, acesso])

  const sair = () => {
    if (!saidaPendente.current) {
      const aviso = toast.loading('Confirmando a saída…')
      // Antes de sair: o aparelho com o app deixa de receber os avisos desta conta (sem travar a saída).
      const desligarApp = acesso ? Promise.race([cancelarAppNativo(acesso).catch(() => false), new Promise(r => setTimeout(r, 3000))]) : Promise.resolve()
      saidaPendente.current = desligarApp.then(() => confirmarSaidaDaSessao(opcoes => supabase.auth.signOut(opcoes))).then(() => {
        toast.dismiss(aviso)
        return true
      }).catch(() => {
        toast.error('Não foi possível confirmar a saída. Tente novamente ou use uma janela privada para entrar em outra conta.', { id: aviso })
        return false
      }).finally(() => { saidaPendente.current = null })
    }
    return saidaPendente.current
  }

  if (erro) return <FalhaAcesso aoTentar={() => setTentativa(n => n + 1)} />

  return (
    <Ctx.Provider value={{ session, user: session?.user ?? null, carregando, recuperandoSenha, sair }}>
      {children}
    </Ctx.Provider>
  )
}

export function useAuth() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth fora do AuthProvider')
  return c
}
