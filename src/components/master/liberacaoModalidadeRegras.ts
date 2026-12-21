import type { OrgLiberacao, Registro } from './Liberacao'

export type ClienteModalidade = Pick<OrgLiberacao, 'id'|'nome'|'plano'>
export type RegraModalidade = Pick<Registro, 'estado'|'orgs_teste'|'planos'>

export function acessoModalidade(regra: RegraModalidade | undefined, cliente: Pick<ClienteModalidade,'id'|'plano'>, semCadastro: 'liberado'|'oculto') {
  if (!regra) return semCadastro === 'liberado' ? 'Liberada pelo padrão atual' : 'Oculta no padrão atual'
  if (regra.estado === 'liberado') return 'Liberada para todos'
  if (regra.estado === 'em_breve') return 'Em breve: visível, mas não pesquisável'
  if (regra.estado === 'oculto') return 'Oculta'
  const avulsa = regra.orgs_teste.includes(cliente.id)
  const plano = (regra.planos ?? []).includes(cliente.plano)
  if (avulsa && plano) return 'Liberada pelo plano e pela seleção avulsa'
  if (avulsa) return 'Liberada pela seleção avulsa'
  if (plano) return 'Liberada pelo plano'
  return 'Não liberada para este cliente'
}

export function avisoDesligarModalidade(regra: RegraModalidade | undefined, cliente: Pick<ClienteModalidade,'id'|'plano'>) {
  if (regra?.estado === 'liberado') return 'A liberação geral será substituída pela lista dos demais clientes cadastrados hoje. Novos clientes não herdarão este acesso automaticamente.'
  if (regra?.estado === 'teste' && (regra.planos ?? []).includes(cliente.plano))
    return 'O plano será retirado da liberação desta modalidade. Os demais clientes atuais do plano manterão o acesso por seleção avulsa, mas novos clientes do plano não herdarão esse acesso.'
  return 'Só a liberação avulsa deste cliente será removida.'
}

