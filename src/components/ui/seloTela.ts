import { createContext, type ReactNode } from 'react'

/** Selo (Beta/Novo) da tela aberta, definido no Master. Fora do app do cliente fica vazio. */
export const SeloTelaContext = createContext<ReactNode>(null)
