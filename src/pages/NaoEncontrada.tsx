import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'

export default function NaoEncontrada({ embutida }: { embutida?: boolean }) {
  // Fallback da SPA: a rota pública desconhecida não deve entrar no índice.
  // As páginas internas que incorporam este cartão mantêm suas próprias regras.
  useEffect(() => {
    if (embutida) return
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [embutida])

  return (
    <div className={embutida ? 'py-16 text-center' : 'flex min-h-full flex-col items-center justify-center px-4 text-center'}>
      <div className="text-5xl font-bold text-muted-foreground">404</div>
      <p className="mt-2 text-muted-foreground">Página não encontrada.</p>
      <Link to="/app">
        <Button className="mt-6">Ir para o painel</Button>
      </Link>
    </div>
  )
}
