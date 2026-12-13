import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useModulos } from '@/hooks/useModulos'
import { useOrg } from '@/providers/OrgProvider'
import { supabase } from '@/lib/supabase'
import { conferirCertidoes } from '@/lib/conferenciaCertidoes'
import { certidaoDaExigencia } from '@/lib/certidoesDoLeitor'
import type { LeituraEdital } from '@/lib/leitor'

const LIMITE = 500

export function useConferenciaHabilitacao(leitura: LeituraEdital) {
  const { org, empresa } = useOrg()
  const modulos = useModulos()
  const habilitado = !!modulos.estados && modulos.estado('/app/documentos') === 'liberado'
  const vinculos = leitura.resultado.habilitacao.map(h => certidaoDaExigencia(h, leitura.documentos))
  const orgId = org?.id
  const empresaId = empresa?.org_id === orgId ? empresa?.id : undefined
  const chave = JSON.stringify([orgId, empresaId, leitura.controle, leitura.created_at])
  const [pedido, setPedido] = useState('')
  const ativo = !!(habilitado && orgId && empresaId && pedido === chave && vinculos.some(v => v?.comparavel))
  const q = useQuery({
    queryKey: ['cofre-conferencia-leitor', orgId, empresaId],
    enabled: ativo,
    retry: 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('documentos')
        .select('org_id,empresa_id,processo_id,categoria,nome,validade,storage_path')
        .eq('org_id', orgId!).eq('empresa_id', empresaId!).eq('categoria', 'certidao')
        .is('processo_id', null).order('id').limit(LIMITE + 1).abortSignal(signal)
      if (error) throw error
      return { parcial: (data?.length ?? 0) > LIMITE, referencias: conferirCertidoes((data ?? []).slice(0, LIMITE), orgId!, empresaId!) }
    },
  })
  return {
    vinculos, permitido: habilitado, empresa: empresaId ? empresa : null,
    iniciar: () => ativo ? void q.refetch() : setPedido(chave),
    q: ativo ? q : null,
  }
}
