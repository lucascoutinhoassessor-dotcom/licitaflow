import type { QueryClient } from '@tanstack/react-query'

const CHAVE = 'lf:configuracoes-site'
const CONSULTAS = ['site-publico', 'catalogo-planos', 'dias-teste-gratis']

// Páginas abertas em outro aparelho também consultam novamente, enquanto visíveis.
export const ATUALIZACAO_SITE = {
  staleTime: 0,
  refetchOnMount: 'always',
  refetchOnWindowFocus: 'always',
  refetchInterval: 30_000,
} as const

function invalidar(qc: QueryClient) {
  return Promise.all(CONSULTAS.map(chave => qc.invalidateQueries({ queryKey: [chave] })))
}

/** Avisa as outras abas somente depois de uma alteração pública confirmada no banco. */
export async function atualizarConfiguracoesSite(qc: QueryClient) {
  try { localStorage.setItem(CHAVE, crypto.randomUUID()) } catch { /* Sem armazenamento: foco e consulta periódica continuam atualizando. */ }
  await invalidar(qc)
}

export function observarConfiguracoesSite(qc: QueryClient) {
  const ouvir = (evento: StorageEvent) => {
    if (evento.key === CHAVE) void invalidar(qc)
  }
  window.addEventListener('storage', ouvir)
  return () => window.removeEventListener('storage', ouvir)
}
