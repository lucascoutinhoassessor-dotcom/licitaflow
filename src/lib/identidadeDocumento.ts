import { OPCOES_DOCUMENTO, validarOpcoesDocumento } from './documentosPadronizados'
import { supabase } from './supabase'

export async function consultarIdentidadeDocumento(orgId: string, empresaId: string) {
  const { data, error } = await supabase.from('documentos').select('storage_path')
    .eq('org_id', orgId).eq('empresa_id', empresaId).eq('tipo', 'identidade_proposta')
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  if (!data?.storage_path) return { ...OPCOES_DOCUMENTO }
  const arquivo = await supabase.storage.from('arquivos').download(data.storage_path)
  if (arquivo.error) throw arquivo.error
  return validarOpcoesDocumento(JSON.parse(await arquivo.data.text()))
}
