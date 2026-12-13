import { PREFIXO_CLIENTE } from './pwa'
import { consultarComLimite } from './conexao'

export const CAMINHO_ENTRADA_CLIENTE = PREFIXO_CLIENTE + '/entrar?voltar=%2Fapp'

export const mostrarAtalhoDeEntrada = (caminho: string) =>
  /^(?:\/cliente)?\/app(?:\/|$)/.test(caminho)

/** Espera durante o tempo limite da interface, sem apagar credenciais ou interpretar um erro como logout. */
export async function confirmarSaidaDaSessao(
  signOut: (opcoes: { scope: 'local' }) => Promise<{ error: unknown }>,
) {
  const { error } = await consultarComLimite(() => signOut({ scope: 'local' }))
  if (error) throw error
}

/** Usa a entrada oficial apenas se o provedor de sessão confirmou o logout. */
export async function sairDaAreaCliente(confirmar: () => Promise<boolean>, abrirEntrada: (caminho: string) => void) {
  if (await confirmar()) abrirEntrada(CAMINHO_ENTRADA_CLIENTE)
}
