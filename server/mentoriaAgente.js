// Agente da mentoria: quando o master liga "IA redige" num grupo, o banco deixa cada cobrança como rascunho e o
// agendador chama /api/push (ação "mentoria-agente"). Aqui a IA reescreve cada mensagem com o tom de um assistente
// do grupo, usando só os fatos das cobranças. Sem chave da IA ou se a IA falhar, sai o texto pronto do banco.
// Haiku: tarefa curta e repetitiva (regra dos agentes de 21/11/2026).
import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'

export const MODELO_MENTORIA = 'claude-haiku-5-5'

const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['titulo', 'texto'],
  properties: {
    titulo: { type: 'string', description: 'Assunto curto, até 60 caracteres' },
    texto: { type: 'string', description: 'Mensagem de até 500 caracteres' },
  },
}

const SISTEMA = `Você é o assistente de um grupo de mentoria em licitações públicas dentro do LicitaForce e escreve para uma empresa mentorada, em português do Brasil.
Recebe as cobranças do dia daquela empresa (já com os fatos) e reescreve tudo numa mensagem só.
Regras:
- Use só os fatos recebidos. Nunca invente números, datas, órgãos, valores, editais ou metas.
- Mantenha todas as cobranças, a mais urgente primeiro. Datas e horários exatamente como vieram.
- Tom de quem acompanha de perto e cobra com firmeza e incentivo, como um mentor: direto, motivador, sem bronca. Trate por "você".
- Vitórias e metas batidas: comemore de verdade.
- Sem emojis, sem saudação longa, sem assinatura.
- Título com até 60 caracteres; texto com até 500 caracteres, que caiba numa notificação de celular e no WhatsApp.`

const limpar = (s, max) => String(s ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)

/** Reescreve uma mensagem. Devolve null quando a IA não deu um texto aproveitável (sai o texto pronto). */
export async function redigirCobranca({ agente, empresa, titulo, texto, itens, cliente }) {
  const claude = cliente ?? new Anthropic({ timeout: 45_000, maxRetries: 1 })
  const fatos = (itens ?? []).map((i) => ({ tipo: i.chave, assunto: i.titulo, fato: i.frase }))
  const r = await claude.beta.messages.parse({
    model: MODELO_MENTORIA,
    max_tokens: 1500,
    output_config: { effort: 'low', format: jsonSchemaOutputFormat(ESQUEMA) },
    system: SISTEMA,
    messages: [{ role: 'user', content: `Assistente: ${agente}\nEmpresa: ${empresa}\nTexto pronto (referência):\n${titulo}\n${texto}\n\nCobranças (JSON):\n${JSON.stringify(fatos)}` }],
  })
  if (r.stop_reason === 'refusal' || !r.parsed_output) return null
  const t = limpar(r.parsed_output.titulo, 80), x = limpar(r.parsed_output.texto, 700)
  return t.length >= 3 && x.length >= 10 ? { titulo: t, texto: x } : null
}

/** Publica os rascunhos do agente (com o texto da IA quando der). `chamar`: REST do Supabase com a chave de serviço. */
export async function publicarRascunhos({ token, chamar, env = process.env, redigir = redigirCobranca, limiteMs = 45_000 }) {
  const rpc = (nome, corpo) => chamar(`/rest/v1/rpc/${nome}`, { method: 'POST', body: JSON.stringify(corpo) })
  const rascunhos = (await rpc('mentoria_agente_rascunhos', { p_token: token })) ?? []
  const comIA = !!env.ANTHROPIC_API_KEY
  const inicio = Date.now()
  let ia = 0, prontas = 0
  for (let i = 0; i < rascunhos.length; i += 5) {
    await Promise.all(rascunhos.slice(i, i + 5).map(async (m) => {
      let novo = null
      if (comIA && Date.now() - inicio < limiteMs) {
        try { novo = await redigir(m) } catch { novo = null }
      }
      await rpc('mentoria_agente_publicar', { p_token: token, p_id: m.id, p_titulo: novo?.titulo ?? null, p_texto: novo?.texto ?? null })
      if (novo) ia++; else prontas++
    }))
  }
  return { ia, prontas }
}
