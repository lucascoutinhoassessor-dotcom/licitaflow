/** Endereço público de uma oportunidade, para compartilhar com quem não tem conta (sem login, sem arquivos). */
export function linkPublicoOportunidade(cnpj: string, ano: string | number, seq: string | number) {
  return `${window.location.origin}/oportunidade/${cnpj}/${ano}/${seq}`
}
