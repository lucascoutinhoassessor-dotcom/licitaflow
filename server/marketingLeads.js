import { excedeuLimite } from './protecao.js'

const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const slugValido = /^[a-z0-9]+(-[a-z0-9]+)*$/
const campoValido = /^[a-z0-9_-]{1,64}$/
const utms = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id']

function validarRespostas(formulario, pedido) {
  if (typeof pedido.email !== 'string' || typeof pedido.respostas !== 'object' || Array.isArray(pedido.respostas) || !pedido.respostas) return null
  const email = pedido.email.trim().toLowerCase()
  if (email.length > 254 || !emailValido.test(email)) return null
  const respostas = Object.create(null)
  for (const campo of formulario.campos) {
    if (!campoValido.test(campo.id) || typeof campo.rotulo !== 'string') return null
    const valor = typeof pedido.respostas[campo.id] === 'string' ? pedido.respostas[campo.id].trim() : ''
    if (!valor) {
      if (campo.obrigatorio) return null
      continue
    }
    if (valor.length > 500 || (campo.tipo === 'selecao' && !campo.opcoes?.includes(valor))
      || (campo.tipo === 'telefone' && !/^\+?[\d\s()-]{8,25}$/.test(valor))) return null
    respostas[campo.id] = { pergunta: campo.rotulo, valor }
  }
  return { email, respostas }
}

export async function captarLead(pedido, req, res, chamar) {
  const ip = String(req.headers['x-vercel-forwarded-for'] ?? req.socket?.remoteAddress ?? 'desconhecido').slice(0, 64)
  if (excedeuLimite('marketing-leads', ip, 8, 60_000)) return res.status(429).json({ error: 'Aguarde um minuto antes de tentar novamente.' })
  const slug = pedido.campanha
  if (typeof slug !== 'string' || slug.length > 64 || !slugValido.test(slug) || JSON.stringify(pedido).length > 12000) {
    return res.status(400).json({ error: 'Dados do formulário inválidos.' })
  }
  if (pedido.site) return res.json({ ok: true })
  const [pagina] = await chamar(`/rest/v1/landing_campanhas?select=conteudo,publicar_em,encerrar_em&slug=eq.${slug}&publicada=eq.true&limit=1`)
  const formulario = pagina?.conteudo?.formulario
  const agora = Date.now()
  if (!formulario?.ativo || !Array.isArray(formulario.campos) || typeof formulario.finalidade !== 'string'
    || (pagina.publicar_em && Date.parse(pagina.publicar_em) > agora) || (pagina.encerrar_em && Date.parse(pagina.encerrar_em) <= agora)) {
    return res.status(404).json({ error: 'Formulário indisponível.' })
  }
  const dados = validarRespostas(formulario, pedido)
  if (!dados || pedido.atendimento !== true) return res.status(400).json({ error: 'Confira os campos e autorize o contato para atendimento.' })
  const origem = Object.fromEntries(utms.flatMap(chave => {
    const valor = pedido.origem?.[chave]
    return typeof valor === 'string' && /^[\p{L}\p{N} _.~+%-]{1,128}$/u.test(valor) ? [[chave, valor]] : []
  }))
  const salvo = await chamar('/rest/v1/rpc/marketing_registrar_lead', {
    method: 'POST', body: JSON.stringify({ p_campanha: slug, p_formulario: formulario, p_email: dados.email,
      p_respostas: dados.respostas, p_origem: origem, p_promocional: formulario.promocional === true && pedido.promocional === true }),
  })
  return salvo ? res.json({ ok: true }) : res.status(409).json({ error: 'A página foi atualizada. Recarregue e tente novamente.' })
}
