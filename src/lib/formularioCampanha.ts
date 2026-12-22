export interface CampoLead {
  id: string
  rotulo: string
  tipo: 'texto' | 'paragrafo' | 'telefone' | 'selecao'
  obrigatorio: boolean
  opcoes?: string[]
}

export interface FormularioCampanha {
  ativo: boolean
  titulo: string
  finalidade: string
  promocional: boolean
  posicao: 'antes-video' | 'depois-video'
  campos: CampoLead[]
}

export const formularioInicial: FormularioCampanha = {
  ativo: false,
  titulo: 'Solicite atendimento comercial',
  finalidade: 'Usaremos seus dados para responder ao atendimento comercial solicitado.',
  promocional: false,
  posicao: 'depois-video',
  campos: [],
}

export const tiposCampo: Record<CampoLead['tipo'], string> = {
  texto: 'Texto curto', paragrafo: 'Texto longo', telefone: 'Telefone', selecao: 'Lista de opções',
}

export function formularioValido(formulario: FormularioCampanha) {
  return !formulario.ativo || (formulario.titulo.trim().length >= 3
    && formulario.finalidade.trim().length >= 5 && formulario.campos.length <= 15
    && formulario.campos.every(campo => campo.rotulo.trim().length > 0 &&
      (campo.tipo !== 'selecao' || campo.opcoes?.some(opcao => opcao.trim()))))
}
