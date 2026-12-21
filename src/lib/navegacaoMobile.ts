import type { ItemNav } from './navegacao'

// Os itens chegam já filtrados por plano/organização e pelo vínculo de mentoria.
// Um atalho novo não é criado nem liberado aqui: só é destinado a um dos menus.
const ROTAS_OPERACIONAIS = new Set([
  '/mercados',
  '/app/documentos',
  '/app/mentoria',
  '/app/metas',
  '/app/quadro',
  '/app/avisos',
])

export function separarNavegacaoMobile(conta: ItemNav[], ia: ItemNav | null) {
  const perfil: ItemNav[] = []
  const mais: ItemNav[] = ia ? [ia] : []
  for (const item of conta) {
    if (ROTAS_OPERACIONAIS.has(item.rota)) mais.push(item)
    else perfil.push(item)
  }
  return { perfil, mais }
}
