// Link enviado pelo agente do CallBotAI traz ?sck=cb-…: guarda por 30 dias para ligar a contratação à venda.
const CHAVE = 'lf-origem-venda'
const VALIDADE = 30 * 864e5
const valido = (v: unknown): v is string => typeof v === 'string' && /^cb-[a-z0-9]{20,40}$/.test(v)

export function guardarOrigemVenda(busca: string, agora = Date.now()) {
  const codigo = new URLSearchParams(busca).get('sck')
  if (!valido(codigo)) return
  try { localStorage.setItem(CHAVE, JSON.stringify({ codigo, em: agora })) } catch { /* armazenamento indisponível */ }
}

export function origemVenda(agora = Date.now()): string | undefined {
  try {
    const d = JSON.parse(localStorage.getItem(CHAVE) ?? 'null')
    return valido(d?.codigo) && agora - d.em < VALIDADE ? d.codigo : undefined
  } catch { return undefined }
}
