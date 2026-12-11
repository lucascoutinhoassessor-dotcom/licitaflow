const CHAVE_ANIMACOES = 'lf-animacoes-assistentes-pausadas'

export function lerPausaAssistentes(): boolean {
  try { return localStorage.getItem(CHAVE_ANIMACOES) === '1' } catch { return false }
}

export function salvarPausaAssistentes(pausadas: boolean): boolean {
  try {
    localStorage.setItem(CHAVE_ANIMACOES, pausadas ? '1' : '0')
    return true
  } catch { return false }
}
