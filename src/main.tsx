import { StrictMode } from 'react'
import { observarConfiguracoesSite } from './lib/configuracoesSite'
import { createRoot } from 'react-dom/client'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster, toast } from 'sonner'
import App from './App'
import { AuthProvider } from './providers/AuthProvider'
import { InstalacaoProvider } from './providers/InstalacaoProvider'
import './index.css'
import { liberarSomNoPrimeiroToque, tocarPing } from './lib/ping'
import { iniciarRegistroUso } from './lib/registroUso'
import { recarregarParaVersaoNova } from './components/LimiteDeErro'
import { LimiteErro } from './components/LimiteErro'
import { avisarFaltaNoBanco } from './lib/faltaBanco'
import { guardarOrigemVenda } from './lib/origemVenda'
import { instalarMarca } from './lib/marcaDagua'

// Marca secreta no código publicado: prova de cópia (src/lib/marcaDagua.ts).
instalarMarca()

// Link de venda do CallBotAI: guarda o código antes de a pessoa passar pelo cadastro.
guardarOrigemVenda(window.location.search)

// Propostas do botão favorito do Compras.gov.br chegam depois do # do endereço. Guarda antes do login,
// que pode trocar de página e perder o #; a página /app/importar-propostas lê daqui.
if (window.location.hash.startsWith('#lf-propostas=')) {
  try { sessionStorage.setItem('lf-propostas', window.location.hash.slice(14)) } catch { /* sem armazenamento */ }
  history.replaceState(null, '', window.location.pathname + window.location.search)
}

// Registro de uso, erros e lentidão por usuário (master → Logs → Uso dos clientes).
iniciarRegistroUso()

// Deploy novo apaga os arquivos da versão antiga: quem estava com o app aberto pede um arquivo que não
// existe mais e a página não abre. Recarrega uma vez para pegar a versão nova (src/components/LimiteDeErro.tsx).
window.addEventListener('vite:preloadError', (e) => {
  if (navigator.onLine && recarregarParaVersaoNova()) e.preventDefault()
})

// Tabela/função que o banco de produção ainda não tem: avisa o master (Saúde do sistema). Com a correção
// automática ligada, o servidor aplica a migração e as telas consultam de novo sozinhas.
const aoFaltarNoBanco = (e: unknown) => void avisarFaltaNoBanco(e, () => {
  void queryClient.invalidateQueries()
  toast.success('Ajustamos o sistema automaticamente. Se algo não carregou, tente de novo.')
})
const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: aoFaltarNoBanco }),
  mutationCache: new MutationCache({ onError: aoFaltarNoBanco }),
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
  },
})

const pararObservacaoSite = observarConfiguracoesSite(queryClient)
if (import.meta.hot) import.meta.hot.dispose(pararObservacaoSite)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LimiteErro><InstalacaoProvider><AuthProvider>
        <App />
        <Toaster richColors position="top-right" />
      </AuthProvider></InstalacaoProvider></LimiteErro>
    </QueryClientProvider>
  </StrictMode>,
)
window.dispatchEvent(new Event('lf:iniciado'))

// Abertura animada (desenhada em index.html antes do JavaScript), só no app instalado (classe posta por
// public/pwa.js): sai depois que a animação termina. No navegador comum ela nunca aparece.
const splash = document.getElementById('lf-splash')
if (splash && !document.documentElement.classList.contains('lf-instalado')) splash.remove()
else if (splash) {
  const animar = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  setTimeout(() => {
    splash.classList.add('sair')
    setTimeout(() => splash.remove(), 500)
  }, Math.max(0, (animar ? 1750 : 300) - performance.now()))
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const registrar = () => { navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => { /* A aplicação online continua disponível. */ }) }
  if (document.readyState === 'complete') registrar()
  else window.addEventListener('load', registrar, { once: true })
}

if ('serviceWorker' in navigator) {
  // O sw.js escolhe uma única janela para tocar (tocar: true), mesmo minimizada ou em segundo plano.
  // Sem o campo (sw.js antigo ainda ativo), vale a regra anterior: só a janela visível toca.
  liberarSomNoPrimeiroToque()
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.tipo !== 'push-ping') return
    if (e.data.tocar === true || (e.data.tocar === undefined && document.visibilityState === 'visible')) void tocarPing(e.data.som)
  })
}
