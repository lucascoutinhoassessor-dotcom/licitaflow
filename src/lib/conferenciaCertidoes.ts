import { CERTIDOES_COMUNS, situacaoValidade } from './dominio'
import type { Documento } from '@/types/db'

/** Lista de referência, não ranking nem lista de exigências do edital. */
export const CERTIDOES_DE_REFERENCIA = [
  { nome: CERTIDOES_COMUNS[0], aliases: ['CND Federal', 'Certidão Conjunta Receita Federal e PGFN'] },
  { nome: CERTIDOES_COMUNS[1], aliases: ['FGTS', 'CRF', 'Certificado de Regularidade do FGTS'] },
  { nome: CERTIDOES_COMUNS[2], aliases: ['CNDT', 'Certidão Negativa de Débitos Trabalhistas'] },
  { nome: CERTIDOES_COMUNS[3], aliases: ['Certidão Negativa de Débitos Estaduais'] },
  { nome: CERTIDOES_COMUNS[4], aliases: ['Certidão Negativa de Débitos Municipais'] },
  { nome: CERTIDOES_COMUNS[5], aliases: ['Certidão Negativa de Falência', 'Certidão de Falência'] },
] as const

type Registro = Pick<Documento, 'org_id' | 'empresa_id' | 'processo_id' | 'categoria' | 'nome' | 'storage_path' | 'validade'>

function normalizar(texto: string) {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').replace(/[^a-z0-9]+/g, ' ').trim()
}

function dataRegistrada(data: string | null): string | null {
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return null
  const dia = new Date(`${data}T00:00:00.000Z`)
  return Number.isFinite(dia.getTime()) && dia.toISOString().slice(0, 10) === data ? data : null
}

export function conferirCertidoes(docs: readonly Registro[], orgId: string, empresaId: string, hoje = new Date()) {
  if (!orgId || !empresaId) return []
  const escopo = docs.filter(d => d.org_id === orgId && d.empresa_id === empresaId && d.processo_id === null && d.categoria === 'certidao')
  return CERTIDOES_DE_REFERENCIA.map(c => {
    const nomes = new Set([c.nome, ...c.aliases].map(normalizar))
    const registros = escopo.filter(d => nomes.has(normalizar(d.nome)))
    const arquivos = registros.filter(r => !!r.storage_path)
    const datas = arquivos.map(d => dataRegistrada(d.validade)).filter((data): data is string => !!data).sort()
    const validade = datas[datas.length - 1] ?? null
    const situacao = arquivos.length
      ? situacaoValidade(validade, 15, hoje)
      : registros.length ? 'sem_arquivo' : 'nao_identificada'
    return { nome: c.nome, situacao: situacao === 'vencido' && arquivos.length > datas.length ? 'sem_validade' as const : situacao }
  })
}
