import type { OrganizacaoComPapel } from '@/types/db'

type OrganizacaoEntrada = Pick<OrganizacaoComPapel, 'id' | 'plano' | 'papel' | 'suspensa'>
const pulosNestaPagina = new Set<string>()
const chavePulo = (usuario: string, org: string) => `lf-pular-primeira-empresa:${usuario}:${org}`

export function pulouPrimeiraEmpresa(usuario: string, org: string) {
  const chave = chavePulo(usuario, org)
  if (pulosNestaPagina.has(chave)) return true
  try { return localStorage.getItem(chave) === '1' } catch { return false }
}

export function pularPrimeiraEmpresa(usuario: string, org: string) {
  const chave = chavePulo(usuario, org)
  // Permite transitar ao painel mesmo quando o navegador bloqueia acesso ao armazenamento.
  pulosNestaPagina.add(chave)
  try { localStorage.setItem(chave, '1') } catch { /* a preferência vale até fechar/recarregar */ }
}

export function etapaEntrada(org: OrganizacaoEntrada | null, quantidadeEmpresas: number, pulou: boolean) {
  if (!org) return 'organizacao'
  if (org.suspensa) return 'suspensa'
  if (quantidadeEmpresas > 0 || pulou || org.plano === 'interno_equipe' || (org.papel !== 'owner' && org.papel !== 'admin')) return 'painel'
  return 'empresa'
}
