// Vigia das cargas que dependem do agendamento do GitHub (que é "melhor esforço" e já pulou horário).
// O banco chama de hora em hora (/api/push {acao:'vigia-cargas'}, token do agendador). Para cada carga:
//   rodou com sucesso desde o último horário → ok
//   está rodando, ou ainda dentro da folga de 1 h → aguardando
//   passou da folga sem sucesso → dispara de novo (até 2 tentativas até a próxima rodada)
//   nem assim → avisa os masters (push, com reserva por e-mail), uma vez por horário perdido.
// Precisa de GITHUB_VIGIA_TOKEN: token "fine-grained" só deste repositório, permissão Actions: leitura e escrita.

export const REPO = 'lucascoutinhoassessor-dotcom/licitaflow'
const HORA = 3600_000
const FOLGA = HORA
const MAX_TENTATIVAS = 2
const EM_CURSO = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested'])

// Horários em UTC (Brasília é UTC-3 o ano todo).
export const CARGAS = [
  { carga: 'mercado', nome: 'Análise de mercado (carga diária)', workflow: 'atualizar-mercado.yml', antes: 3 * HORA,
    esperado: (agora) => { const d = new Date(agora); d.setUTCHours(9, 23, 0, 0); if (d > agora) d.setUTCDate(d.getUTCDate() - 1); return d } },
  { carga: 'derrotas', nome: 'Análise de empresas (derrotas, semanal)', workflow: 'atualizar-derrotas.yml', antes: 24 * HORA,
    esperado: (agora) => { const d = new Date(agora); d.setUTCHours(18, 17, 0, 0); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); if (d > agora) d.setUTCDate(d.getUTCDate() - 7); return d } },
]

const brasilia = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })

/** Decide o que fazer com uma carga a partir das execuções do GitHub (mais recentes primeiro). */
export function avaliarCarga(def, execucoes, agora) {
  const esperado = def.esperado(agora)
  const desde = esperado.getTime() - def.antes
  const recentes = execucoes.filter(r => Date.parse(r.created_at) >= desde)
  const sucesso = execucoes.find(r => r.conclusion === 'success')
  const base = { carga: def.carga, esperado_em: esperado.toISOString(), ultima_ok_em: sucesso ? sucesso.updated_at : null }
  const ok = recentes.find(r => r.conclusion === 'success')
  if (ok) return { ...base, situacao: 'ok', detalhe: `Rodou às ${brasilia(ok.updated_at)}.` }
  // Uma execução longa iniciada antes da janela também deve impedir sobreposição.
  const rodando = execucoes.find(r => EM_CURSO.has(r.status))
  if (rodando) return { ...base, situacao: 'aguardando', detalhe: `Em andamento desde ${brasilia(rodando.created_at)}.` }
  const atraso = agora.getTime() - esperado.getTime()
  if (atraso < FOLGA) return { ...base, situacao: 'aguardando', detalhe: `Horário: ${brasilia(esperado)}.` }
  const falhas = recentes.filter(r => r.conclusion && r.conclusion !== 'success')
  if (falhas.length < MAX_TENTATIVAS) return { ...base, situacao: 'disparada', disparar: true,
    detalhe: falhas.length ? `A rodada falhou; nova tentativa disparada.` : `Não rodou no horário (${brasilia(esperado)}); disparada pelo vigia.` }
  const ultima = falhas[0]
  return { ...base, situacao: 'atrasada', avisar: true, link: ultima?.html_url ?? null,
    detalhe: falhas.length ? `Falhou ${falhas.length} vez(es) desde ${brasilia(esperado)}.` : `Não rodou desde ${brasilia(esperado)}, nem com o disparo do vigia.` }
}

export async function vigiarCargas({ token, chamar, env = process.env, fetcher = fetch, agora = new Date() }) {
  const rpc = (nome, corpo) => chamar(`/rest/v1/rpc/${nome}`, { method: 'POST', body: JSON.stringify(corpo) })
  await rpc('lembretes_autorizar', { p_token: token })
  const dia = agora.toISOString().slice(0, 10)
  const gh = env.GITHUB_VIGIA_TOKEN
  const github = (caminho, opcoes = {}) => fetcher(`https://api.github.com/repos/${REPO}${caminho}`, {
    ...opcoes, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${gh}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'licitaforce-vigia', ...opcoes.headers },
  })
  const semAcesso = async (detalhe) => {
    await rpc('vigia_cargas_registrar', { p_token: token, p_cargas: [{ carga: 'github', situacao: 'sem_acesso', detalhe }] })
    await rpc('vigia_cargas_avisar', { p_token: token, p_chave: `vigia:github:${dia}`, p_titulo: 'Vigia das cargas sem acesso ao GitHub',
      p_texto: `${detalhe} Enquanto isso, as cargas da Análise de mercado e da Análise de empresas não são conferidas.` })
    return { situacao: 'sem_acesso', detalhe }
  }
  if (!gh || gh.length < 20) return semAcesso('Falta o token GITHUB_VIGIA_TOKEN na Vercel.')

  const resultado = []
  for (const def of CARGAS) {
    const r = await github(`/actions/workflows/${def.workflow}/runs?per_page=20`)
    if (r.status === 401 || r.status === 403) return semAcesso(`O GitHub recusou o token (${r.status}): ele venceu ou não tem permissão de Actions.`)
    if (!r.ok) return semAcesso(`O GitHub não respondeu à consulta de ${def.workflow} (${r.status}).`)
    const { workflow_runs: execucoes = [] } = await r.json()
    const a = avaliarCarga(def, execucoes, agora)
    if (a.disparar) {
      const d = await github(`/actions/workflows/${def.workflow}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }), headers: { 'Content-Type': 'application/json' } })
      if (d.status === 204) a.disparada_em = agora.toISOString()
      else { a.situacao = 'atrasada'; a.avisar = true; a.detalhe = `${a.detalhe} Mas o GitHub recusou o disparo (${d.status}).` }
    }
    if (a.avisar) await rpc('vigia_cargas_avisar', { p_token: token, p_chave: `vigia:${def.carga}:${a.esperado_em.slice(0, 13)}`,
      p_titulo: `Carga atrasada: ${def.nome}`,
      p_texto: `${a.detalhe} A tela continua com os dados anteriores. Veja em Integrações ou rode à mão no GitHub (Actions → ${def.workflow}).` })
    resultado.push({ carga: a.carga, situacao: a.situacao, detalhe: a.detalhe, esperado_em: a.esperado_em, ultima_ok_em: a.ultima_ok_em, disparada_em: a.disparada_em ?? null })
  }
  await rpc('vigia_cargas_registrar', { p_token: token, p_cargas: resultado })
  return { cargas: resultado }
}
