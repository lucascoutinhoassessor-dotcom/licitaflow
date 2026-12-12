// IA de engajamento (Master → IA de engajamento, migração 20261212090000).
// No horário de cada turno o banco escolhe, para cada cliente, o modelo mais útil conforme o uso dele e deixa a
// mensagem como rascunho; o agendador chama /api/push {acao:'engajamento'} e aqui a IA reescreve cada rascunho
// para aquele cliente (tom e orientações do master, números do próprio cliente), sem inventar fatos.
// Qual IA: a chave ANTHROPIC_API_KEY da Vercel (Haiku), se houver; senão, a IA cadastrada em Master → IA dos agentes
// (o Gemini só para os clientes liberados ali). Sem IA, se ela falhar ou demorar, sai o texto do modelo.
import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'
import { conversarIA } from './iaCliente.js'

export const MODELO_ENGAJAMENTO = { modelo: 'claude-haiku-5-5', entrada: 0.1, saida: 0.5 }

const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['titulo', 'texto'],
  properties: {
    titulo: { type: 'string', description: 'Assunto curto, até 60 caracteres' },
    texto: { type: 'string', description: 'Mensagem de até 300 caracteres' },
  },
}

const TONS = {
  animado: 'animado e próximo, como uma parceira de negócios que torce pelo cliente',
  profissional: 'profissional e cordial, sem gírias',
  direto: 'curto e direto, uma frase de contexto e o convite',
}

const TURNOS = { manha: 'manhã', almoco: 'meio do dia', tarde: 'tarde', fim: 'fim do dia' }

const SISTEMA = `Você é a assistente do LicitaForce (plataforma de licitações públicas) e manda uma mensagem curta de engajamento a um cliente, em português do Brasil.
O objetivo é o cliente abrir o app agora e dar o próximo passo da rotina dele em licitações.
Recebe a mensagem pronta do turno (os fatos estão corretos), os números de uso do cliente e as orientações do administrador.
Regras:
- Mantenha os fatos da mensagem pronta (números, nomes, horários) exatamente como vieram.
- Use só fatos da mensagem pronta e dos números do cliente. Nunca invente números, datas, órgãos, valores, editais ou funções do app.
- Siga as orientações do administrador (gerais e deste cliente) quando não contrariarem estas regras.
- Trate o cliente por "você" e, se houver nome, pelo primeiro nome. Combine a saudação com o turno do dia.
- Termine com um convite curto à ação ligado ao assunto.
- Números do Plano de hoje (plano_feitas, plano_total, plano_faltam, sequencia, pontos, pontos_hoje, nivel) só valem se a mensagem pronta falar deles.
- Sem emojis, sem assinatura, sem pressão exagerada.
- Título com até 60 caracteres; texto com até 300 caracteres, que caiba numa notificação de celular.`

const limpar = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

function pedido(m) {
  const orientacoes = [m.orientacao_geral && `Gerais: ${m.orientacao_geral}`, m.orientacao_cliente && `Deste cliente: ${m.orientacao_cliente}`].filter(Boolean).join('\n') || 'Nenhuma.'
  return `Cliente: ${m.cliente}\nTurno: ${TURNOS[m.turno] ?? m.turno}\nTom: ${TONS[m.tom] ?? TONS.animado}\nOrientações do administrador:\n${orientacoes}\n\nMensagem pronta:\n${m.titulo}\n${m.texto}\n\nNúmeros de uso do cliente (JSON):\n${JSON.stringify(m.sinais ?? {})}`
}

function aproveitar(p) {
  if (!p || typeof p !== 'object') return null
  const titulo = limpar(p.titulo, 80), texto = limpar(p.texto, 500)
  return titulo.length >= 3 && texto.length >= 10 ? { titulo, texto } : null
}

/** Reescreve uma mensagem com o Haiku (chave da Vercel). Devolve null quando a IA não deu um texto aproveitável. */
export async function redigirEngajamento(m, sdk) {
  const claude = sdk ?? new Anthropic({ timeout: 45_000, maxRetries: 1 })
  const r = await claude.beta.messages.parse({
    model: MODELO_ENGAJAMENTO.modelo,
    max_tokens: 1200,
    output_config: { effort: 'low', format: jsonSchemaOutputFormat(ESQUEMA) },
    system: SISTEMA,
    messages: [{ role: 'user', content: pedido(m) }],
  })
  if (r.stop_reason === 'refusal' || !r.parsed_output) return null
  return aproveitar(r.parsed_output)
}

/** Primeiro objeto JSON de uma resposta em texto (aceita a resposta entre ```json ... ```). */
export function lerJSON(texto) {
  const m = /\{[\s\S]*\}/.exec(String(texto ?? ''))
  if (!m) return null
  try { return JSON.parse(m[0]) } catch { return null }
}

/**
 * Reescreve com a IA cadastrada no painel (Gemini, ChatGPT ou Claude). `ia`: {provedor, chave, modelo, modelosPermitidos}.
 * Responde em JSON pelo próprio texto, com teto de tempo para não segurar a rodada.
 */
export async function redigirComChave(m, ia, { fetcher = fetch, conversar = conversarIA, tempoMs = 30_000 } = {}) {
  let relogio
  const limite = new Promise((_, rejeitar) => { relogio = setTimeout(() => rejeitar(new Error('A IA demorou para responder.')), tempoMs) })
  try {
    const r = await Promise.race([conversar({ provedor: ia.provedor, chave: ia.chave, modelo: ia.modelo, modelosPermitidos: ia.modelosPermitidos, fetcher, pausa: 500, maxTokens: 2000,
      sistema: `${SISTEMA}\nResponda só com um objeto JSON no formato {"titulo": "...", "texto": "..."}, sem nada fora dele.`,
      mensagens: [{ papel: 'usuario', texto: pedido(m) }] }), limite])
    return aproveitar(lerJSON(r?.texto))
  } finally { clearTimeout(relogio) }
}

/**
 * Publica os rascunhos do turno (com o texto da IA quando der). `chamar`: REST do Supabase com a chave de serviço.
 * `obterChave(org)`: IA do painel para aquele cliente (null quando não há ou o Gemini não está liberado para ele).
 */
export async function publicarEngajamento({ token, chamar, env = process.env, redigir = redigirEngajamento, obterChave = null, redigirPainel = redigirComChave, limiteMs = 45_000 }) {
  const rpc = (nome, corpo) => chamar(`/rest/v1/rpc/${nome}`, { method: 'POST', body: JSON.stringify(corpo) })
  const rascunhos = (await rpc('engajamento_rascunhos', { p_token: token })) ?? []
  const chaves = new Map()
  const iaDo = (org) => {
    if (!obterChave || !org) return null
    if (!chaves.has(org)) chaves.set(org, Promise.resolve().then(() => obterChave(org)).catch(() => null))
    return chaves.get(org)
  }
  const inicio = Date.now()
  let ia = 0, prontas = 0
  for (let i = 0; i < rascunhos.length; i += 5) {
    await Promise.all(rascunhos.slice(i, i + 5).map(async (m) => {
      let novo = null
      if (Date.now() - inicio < limiteMs) {
        try {
          if (env.ANTHROPIC_API_KEY) novo = await redigir(m)
          else { const chave = await iaDo(m.org_id); if (chave) novo = await redigirPainel(m, chave) }
        } catch { novo = null }
      }
      const saiu = await rpc('engajamento_publicar', { p_token: token, p_id: m.id, p_titulo: novo?.titulo ?? null, p_texto: novo?.texto ?? null })
      if (saiu === false) return
      if (novo) ia++; else prontas++
    }))
  }
  return { ia, prontas }
}

/**
 * Prévia com a IA para o master (nada é gravado): o banco diz o que cada turno mandaria hoje ao cliente
 * (admin_engajamento_previa) e a IA reescreve cada mensagem como faria na rotina.
 */
export async function previaEngajamentoIA({ previa, cliente, config, redigir = redigirEngajamento }) {
  const turnos = []
  for (const t of previa?.turnos ?? []) {
    if (!t.modelo) { turnos.push(t); continue }
    let ia = null
    try {
      ia = await redigir({ cliente, turno: t.turno, titulo: t.titulo, texto: t.texto, sinais: previa.sinais, tom: config?.tom,
        orientacao_geral: config?.orientacao, orientacao_cliente: config?.orientacao_cliente })
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw Object.assign(new Error('A chave da IA foi recusada. Confira ANTHROPIC_API_KEY na Vercel.'), { status: 503 })
      ia = null
    }
    turnos.push({ ...t, ia })
  }
  return { ...previa, turnos }
}
