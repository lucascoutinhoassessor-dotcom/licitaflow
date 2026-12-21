// A interface fica desligada por padrão. Prévia e localhost não recebem este opt-in.
export function centralPainelAtivo() {
  return import.meta.env.VITE_LF_CENTRAL_PAINEL_ATIVO === '1'
    && typeof window !== 'undefined' && window.location.hostname === 'licitaforce.com.br'
}

export function centralWhatsAppAtivo() {
  return centralPainelAtivo() && import.meta.env.VITE_LF_CENTRAL_WHATSAPP_ATIVO === '1'
}

export function centralChatAtivo() {
  return centralPainelAtivo() && import.meta.env.VITE_LF_CENTRAL_CHAT_ATIVO === '1'
}
