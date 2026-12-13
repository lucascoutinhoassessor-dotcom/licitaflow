import { describe, expect, it } from 'vitest'
import { conferirCertidoes } from './conferenciaCertidoes'
import type { Documento } from '@/types/db'

type Registro = Parameters<typeof conferirCertidoes>[0][number]
const hoje = new Date(2026, 11, 10, 12)
const registro = (parcial: Partial<Registro> = {}): Registro => ({
  org_id: 'org', empresa_id: 'empresa', processo_id: null, categoria: 'certidao',
  nome: 'CND Federal', storage_path: 'org/documentos/original.pdf', validade: '2027-04-04', ...parcial,
})
const consultar = (docs: Registro[]) => conferirCertidoes(docs, 'org', 'empresa', hoje)

describe('conferência de certidões', () => {
  it('não usa outras empresas, organização, processo ou declaração, nem associação vaga', () => {
    const registros = [
      registro({ empresa_id: 'vizinha' }), registro({ org_id: 'alheia' }), registro({ empresa_id: null }),
      registro({ processo_id: 'proc' }), registro({ categoria: 'declaracao' as Documento['categoria'] }),
      registro({ nome: 'Declaração para futura CND Federal' }),
      registro({ nome: 'Balanço patrimonial' }),
    ]
    expect(consultar(registros)).toHaveLength(6)
    expect(consultar(registros).every(c => c.situacao === 'nao_identificada')).toBe(true)
    expect(conferirCertidoes(registros, 'org', '', hoje)).toEqual([])
  })
  it('reconhece somente nomes de cadastro e aliases explícitos normalizados', () => {
    expect(consultar([registro({ nome: '  Certidão Negativa de Débitos   Trabalhistas ' })])[2].situacao).toBe('valido')
  })
  it('não confunde metadados com arquivo, ou data impossível com vigência', () => {
    expect(consultar([registro({ storage_path: null })])[0].situacao).toBe('sem_arquivo')
    expect(consultar([registro({ validade: '2026-02-30' })])[0].situacao).toBe('sem_validade')
  })
  it('usa a data mais recente entre arquivos, sem apagar as versões do cofre', () => {
    expect(consultar([registro({ validade: '2026-10-10' }), registro({ validade: '2026-12-12' })])[0].situacao).toBe('vence_em_breve')
    expect(consultar([registro({ validade: '2026-10-10' }), registro({ validade: null })])[0].situacao).toBe('sem_validade')
    expect(consultar([registro({ validade: '2026-10-10' })])[0].situacao).toBe('vencido')
  })
})
