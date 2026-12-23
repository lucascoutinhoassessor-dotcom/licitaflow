import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { registrar } from '@/lib/registroUso'
import { emOperacaoCritica } from '@/lib/operacaoCritica'

const CHAVE = 'lf-recarregou-versao'

/** Arquivo da página não chegou: quase sempre é deploy novo (os arquivos da versão antiga somem) ou rede caindo. */
export function ehFalhaDeCarregamento(e: unknown): boolean {
  const m = String((e as Error)?.message ?? e)
  return (e as Error)?.name === 'PageLoadTimeoutError' || /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch|ChunkLoadError|Loading chunk|Unable to preload CSS/i.test(m)
}

/** Renova os arquivos guardados antes de recarregar (public/recuperar-acesso.js). */
function recarregar() {
  const renovar = (window as { lfRecarregar?: () => void }).lfRecarregar
  if (renovar) renovar()
  else window.location.reload()
}

/** Recarrega no máximo uma vez por versão nesta aba, sem repetir o laço em rede lenta.
 *  Nunca recarrega durante operação crítica (disputa ao vivo etc.). */
export function recarregarParaVersaoNova(): boolean {
  if (emOperacaoCritica()) return false
  try {
    const anterior = sessionStorage.getItem(CHAVE)
    const versao = import.meta.url
    if (anterior === versao || (anterior && Number.isFinite(Number(anterior)) && Date.now() - Number(anterior) < 30_000)) return false
    sessionStorage.setItem(CHAVE, versao)
  } catch { return false } // Sem guardar a tentativa, um reload poderia se repetir para sempre.
  recarregar()
  return true
}

type Props = { children: ReactNode; chave?: string }
type Estado = { erro: unknown; recarregando: boolean }

/** Sem isto, qualquer erro ao abrir uma página deixa a tela inteira em branco. */
export class LimiteDeErro extends Component<Props, Estado> {
  state: Estado = { erro: null, recarregando: false }

  static getDerivedStateFromError(erro: unknown): Partial<Estado> {
    return { erro }
  }

  componentDidCatch(erro: unknown, info: ErrorInfo) {
    if (ehFalhaDeCarregamento(erro) && navigator.onLine && recarregarParaVersaoNova()) {
      this.setState({ recarregando: true })
      return
    }
    registrar('erro', `Tela quebrou: ${(erro as Error)?.message ?? String(erro)}`, {
      detalhe: { pilha: String((erro as Error)?.stack ?? '').slice(0, 1200), componentes: String(info.componentStack ?? '').slice(0, 800) },
    })
  }

  // Trocar de página limpa o erro: o resto do app continua usável.
  componentDidUpdate(anterior: Props) {
    if (this.state.erro && anterior.chave !== this.props.chave) this.setState({ erro: null, recarregando: false })
  }

  render() {
    const { erro, recarregando } = this.state
    if (!erro) return this.props.children
    if (recarregando) return null
    const carregamento = ehFalhaDeCarregamento(erro)
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
        <AlertTriangle className="h-8 w-8 text-amber-500" />
        <h2 className="text-lg font-semibold">
          {carregamento ? (navigator.onLine ? 'Não foi possível carregar esta página' : 'Sem conexão com a internet') : 'Esta tela teve um problema'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {carregamento
            ? 'Não foi possível abrir esta página. Recarregue para continuar.'
            : 'O erro já foi registrado para a equipe. Recarregue ou volte e tente outra página.'}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            onClick={recarregar}
          >
            Recarregar
          </button>
          <button type="button" className="rounded-md border px-4 py-2 text-sm hover:bg-muted" onClick={() => history.back()}>
            Voltar
          </button>
        </div>
      </div>
    )
  }
}
