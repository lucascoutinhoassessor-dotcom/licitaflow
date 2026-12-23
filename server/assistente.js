import { PROVEDORES, MODELO_VALIDO, SERVICOS_FILA, alternar, chamar, comAlternativa, ordenarParaTeste, geminiGerar, lerFila, naFila, partesAnthropic, partesGemini, partesOpenAI } from './iaCliente.js'
import { portalDe } from './turso-regras.js'
// Assistente da Minha IA: a IA do próprio cliente (Claude, Gemini ou ChatGPT) recebe ferramentas para agir no
// LicitaForce — consultar, criar, alterar, arquivar e excluir processos, prazos e tarefas, ler editais, prospectar
// oportunidades e abrir telas. Tudo roda com o login do usuário (RLS): ele só alcança o que já poderia fazer na tela.
// Ações que apagam ou arquivam não rodam direto: voltam para a tela pedir confirmação.

const ETAPAS = ['captacao', 'analise', 'proposta', 'disputa', 'habilitacao', 'recurso', 'homologado', 'perdido', 'desistencia']
const MODALIDADES = ['pregao_eletronico', 'dispensa_eletronica', 'concorrencia_eletronica', 'pregao_presencial', 'dispensa', 'inexigibilidade', 'concorrencia', 'outra']
const TIPOS_PRAZO = ['sessao', 'proposta', 'esclarecimento', 'impugnacao', 'recurso', 'contrarrazoes', 'habilitacao', 'amostra', 'entrega', 'assinatura', 'vigencia', 'certidao', 'outro']
const UUID = /^[0-9a-f-]{36}$/i

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })
const texto = (v, max = 500) => String(v ?? '').trim().slice(0, max)
const uuid = (v, nome) => { if (!UUID.test(String(v ?? ''))) throw erro(400, `${nome} inválido.`); return String(v) }
const dataIso = (v, nome) => {
  const d = new Date(String(v ?? ''))
  if (Number.isNaN(d.getTime())) throw erro(400, `${nome} inválida. Use data e hora (ex.: 2026-12-05T14:00:00-03:00).`)
  return d.toISOString()
}
const resumo = (p) => p && `${p.numero ? `Nº ${p.numero} · ` : ''}${texto(p.objeto, 120)}${p.orgao_nome ? ` (${texto(p.orgao_nome, 60)})` : ''}`

/** Leitura/escrita no PostgREST com o login do usuário. */
async function rest(ctx, caminho, { metodo = 'GET', corpo, representacao } = {}) {
  const r = await ctx.comoUsuario(caminho, { metodo, corpo, ...(representacao ? { prefer: 'return=representation' } : {}) })
  const j = await r.json().catch(() => null)
  if (!r.ok) throw erro(r.status === 401 || r.status === 403 ? 403 : 400, `O LicitaForce recusou: ${texto(j?.message ?? j?.error ?? r.status, 200)}`)
  return j
}
async function processo(ctx, id) {
  const [p] = await rest(ctx, `processos?id=eq.${uuid(id, 'Processo')}&org_id=eq.${ctx.org}&select=id,empresa_id,numero,objeto,orgao_nome,etapa,pncp_controle,arquivado_em`)
  if (!p) throw erro(404, 'Processo não encontrado nesta conta.')
  return p
}

// ---------- ferramentas ----------
const obj = (props, req = []) => ({ type: 'object', properties: props, required: req })
const s = (descricao, extra = {}) => ({ type: 'string', description: descricao, ...extra })
const n = (descricao) => ({ type: 'number', description: descricao })
const b = (descricao) => ({ type: 'boolean', description: descricao })

export const FERRAMENTAS = [
  {
    nome: 'listar_processos', descricao: 'Lista os processos (licitações) da conta, com filtro por texto e etapa.',
    parametros: obj({ busca: s('Texto no objeto, órgão ou número (opcional)'), etapa: s('Etapa (opcional)', { enum: ETAPAS }), incluir_arquivados: b('Incluir arquivados'), limite: n('Máximo de resultados (até 50)') }),
    async executar(a, ctx) {
      const filtros = [`org_id=eq.${ctx.org}`]
      if (!a.incluir_arquivados) filtros.push('arquivado_em=is.null')
      if (a.etapa && ETAPAS.includes(a.etapa)) filtros.push(`etapa=eq.${a.etapa}`)
      const busca = texto(a.busca, 60).replace(/[(),*]/g, ' ').trim()
      if (busca) filtros.push(`or=(${['objeto', 'orgao_nome', 'numero'].map((c) => `${c}.ilike.*${encodeURIComponent(busca)}*`).join(',')})`)
      const lim = Math.min(50, Math.max(1, Number(a.limite) || 20))
      const lista = await rest(ctx, `processos?${filtros.join('&')}&select=id,numero,objeto,orgao_nome,etapa,data_abertura,valor_estimado,uasg,portal,arquivado_em&order=updated_at.desc&limit=${lim}`)
      return { total: lista.length, processos: lista }
    },
  },
  {
    nome: 'ver_processo', descricao: 'Mostra um processo com itens, prazos, tarefas abertas e o resumo da leitura do edital.',
    parametros: obj({ processo_id: s('id do processo') }, ['processo_id']),
    async executar(a, ctx) {
      const id = uuid(a.processo_id, 'Processo')
      const [p] = await rest(ctx, `processos?id=eq.${id}&org_id=eq.${ctx.org}&select=*`)
      if (!p) throw erro(404, 'Processo não encontrado nesta conta.')
      const [itens, prazos, tarefas] = await Promise.all([
        rest(ctx, `processo_itens?processo_id=eq.${id}&select=id,numero_item,descricao,quantidade,unidade,valor_ref_unit,preco_limite_unit&order=numero_item.asc&limit=60`),
        rest(ctx, `prazos?processo_id=eq.${id}&concluido=is.false&select=id,titulo,tipo,data_hora&order=data_hora.asc&limit=30`),
        rest(ctx, `tarefas?processo_id=eq.${id}&status=neq.concluida&select=id,titulo,status,vencimento&limit=30`),
      ])
      return { processo: p, itens, prazos, tarefas }
    },
  },
  {
    nome: 'ler_edital', descricao: 'Lê o resultado do Leitor de editais do processo (resumo, datas, riscos, habilitação, proposta), se o edital já foi lido.',
    parametros: obj({ processo_id: s('id do processo') }, ['processo_id']),
    async executar(a, ctx) {
      const p = await processo(ctx, a.processo_id)
      if (!p.pncp_controle) return { lido: false, motivo: 'O processo não tem edital do PNCP vinculado.' }
      const r = await ctx.banco(`ia_leituras_edital?controle=eq.${encodeURIComponent(p.pncp_controle)}&select=resultado`)
      const l = (await r.json().catch(() => []))?.[0]?.resultado
      if (!l) return { lido: false, motivo: 'O edital ainda não foi lido. Sugira abrir o Leitor de editais.', abrir: `/app/processos/${p.id}` }
      return { lido: true, resumo: l.resumo, datas: (l.datas ?? []).slice(0, 12), riscos: (l.riscos ?? []).slice(0, 12), habilitacao: (l.habilitacao ?? []).slice(0, 25), proposta: (l.proposta ?? []).slice(0, 15) }
    },
  },
  {
    nome: 'listar_prazos', descricao: 'Lista os próximos prazos da conta.',
    parametros: obj({ dias: n('Quantos dias à frente (padrão 30)'), incluir_concluidos: b('Incluir concluídos') }),
    async executar(a, ctx) {
      const ate = new Date(Date.now() + Math.min(365, Math.max(1, Number(a.dias) || 30)) * 864e5).toISOString()
      const lista = await rest(ctx, `prazos?org_id=eq.${ctx.org}${a.incluir_concluidos ? '' : '&concluido=is.false'}&data_hora=lte.${ate}&select=id,titulo,tipo,data_hora,concluido,processo_id&order=data_hora.asc&limit=50`)
      return { prazos: lista }
    },
  },
  {
    nome: 'listar_tarefas', descricao: 'Lista as tarefas da conta.',
    parametros: obj({ status: s('Status (opcional)', { enum: ['aberta', 'em_andamento', 'concluida'] }) }),
    async executar(a, ctx) {
      const st = ['aberta', 'em_andamento', 'concluida'].includes(a.status) ? `&status=eq.${a.status}` : '&status=neq.concluida'
      return { tarefas: await rest(ctx, `tarefas?org_id=eq.${ctx.org}${st}&select=id,titulo,descricao,status,vencimento,processo_id&order=vencimento.asc.nullslast&limit=50`) }
    },
  },
  {
    nome: 'listar_empresas', descricao: 'Lista as empresas cadastradas na conta.',
    parametros: obj({}),
    async executar(_a, ctx) { return { empresas: await rest(ctx, `empresas?org_id=eq.${ctx.org}&select=id,razao_social,nome_fantasia,cnpj,porte,municipio,uf&order=razao_social.asc`) } },
  },
  {
    nome: 'buscar_oportunidades', descricao: 'Prospecta editais abertos no catálogo do LicitaForce (PNCP) por palavras-chave e estados.',
    parametros: obj({ termo: s('Palavras-chave; várias separadas por ;'), ufs: { type: 'array', items: { type: 'string' }, description: 'Siglas dos estados (opcional)' }, limite: n('Quantos resultados (até 20)') }, ['termo']),
    async executar(a, ctx) {
      const ufs = (Array.isArray(a.ufs) ? a.ufs : []).map((u) => String(u).toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u)).slice(0, 27)
      const r = await rest(ctx, 'rpc/buscar_oportunidades', { metodo: 'POST', corpo: { p_filtros: { busca: texto(a.termo, 200), situacao: 'abertas', ufs, uf: ufs.length === 1 ? ufs[0] : '' }, p_pagina: 1, p_tamanho: Math.min(20, Math.max(1, Number(a.limite) || 10)) } })
      return {
        total: r?.totalRegistros ?? 0,
        oportunidades: (r?.data ?? []).map((c) => ({
          numero: c.numeroCompra ? `${c.numeroCompra}/${c.anoCompra}` : c.numeroControlePNCP,
          portal: ({ comprasnet: 'Compras.gov.br', pcp: 'Portal de Compras Públicas', bll: 'BLL Compras', bnc: 'BNC', licitanet: 'Licitanet', 'licitacoes-e': 'Licitações-e' })[portalDe(c)] ?? c.usuarioNome ?? portalDe(c),
          link_portal: /^https?:\/\//i.test(c.linkSistemaOrigem ?? '') ? c.linkSistemaOrigem : null,
          controle: c.numeroControlePNCP, objeto: texto(c.objetoCompra, 300), orgao: c.orgaoEntidade?.razaoSocial, uf: c.unidadeOrgao?.ufSigla, municipio: c.unidadeOrgao?.municipioNome,
          modalidade: c.modalidadeNome, valor_estimado: c.valorTotalEstimado, encerramento_propostas: c.dataEncerramentoProposta ?? null,
          abrir: `/app/oportunidades/${c.orgaoEntidade?.cnpj}/${c.anoCompra}/${c.sequencialCompra}`,
        })),
      }
    },
  },
  {
    nome: 'criar_processo', descricao: 'Cria um processo (licitação) na conta. Use a empresa da conta quando houver só uma.',
    parametros: obj({ objeto: s('Objeto da licitação'), empresa_id: s('id da empresa (opcional se houver só uma)'), numero: s('Número do pregão/dispensa'), orgao_nome: s('Órgão'), modalidade: s('Modalidade', { enum: MODALIDADES }), data_abertura: s('Data e hora da sessão (ISO)'), valor_estimado: n('Valor estimado'), uasg: s('UASG'), uf: s('UF'), municipio: s('Município'), pncp_controle: s('Número de controle PNCP') }, ['objeto']),
    async executar(a, ctx) {
      let empresa = a.empresa_id
      if (!empresa) {
        const emp = await rest(ctx, `empresas?org_id=eq.${ctx.org}&select=id,razao_social`)
        if (emp.length !== 1) return { criado: false, motivo: emp.length ? 'Há mais de uma empresa: pergunte ao usuário qual usar.' : 'Cadastre uma empresa antes de criar processos.', empresas: emp }
        empresa = emp[0].id
      }
      const corpo = {
        org_id: ctx.org, empresa_id: uuid(empresa, 'Empresa'), objeto: texto(a.objeto, 2000),
        ...(a.numero ? { numero: texto(a.numero, 40) } : {}), ...(a.orgao_nome ? { orgao_nome: texto(a.orgao_nome, 200) } : {}),
        ...(MODALIDADES.includes(a.modalidade) ? { modalidade: a.modalidade } : {}), ...(a.data_abertura ? { data_abertura: dataIso(a.data_abertura, 'Data da sessão') } : {}),
        ...(Number.isFinite(Number(a.valor_estimado)) && a.valor_estimado != null ? { valor_estimado: Number(a.valor_estimado) } : {}),
        ...(a.uasg ? { uasg: texto(a.uasg, 10) } : {}), ...(a.uf ? { uf: texto(a.uf, 2).toUpperCase() } : {}), ...(a.municipio ? { municipio: texto(a.municipio, 80) } : {}),
        ...(a.pncp_controle ? { pncp_controle: texto(a.pncp_controle, 60) } : {}),
      }
      const [p] = await rest(ctx, 'processos', { metodo: 'POST', corpo, representacao: true })
      return { criado: true, processo: { id: p.id, numero: p.numero, objeto: p.objeto }, abrir: `/app/processos/${p.id}` }
    },
  },
  {
    nome: 'atualizar_processo', descricao: 'Altera dados de um processo: etapa, número, objeto, órgão, data da sessão, valores, prioridade, observações.',
    parametros: obj({ processo_id: s('id do processo'), etapa: s('Nova etapa', { enum: ETAPAS }), numero: s('Número'), objeto: s('Objeto'), orgao_nome: s('Órgão'), data_abertura: s('Data e hora da sessão (ISO)'), valor_estimado: n('Valor estimado'), valor_proposto: n('Valor proposto'), prioridade: s('Prioridade', { enum: ['baixa', 'media', 'alta'] }), observacoes: s('Observações') }, ['processo_id']),
    async executar(a, ctx) {
      const p = await processo(ctx, a.processo_id)
      const campos = {}
      if (ETAPAS.includes(a.etapa)) campos.etapa = a.etapa
      for (const c of ['numero', 'objeto', 'orgao_nome', 'observacoes']) if (a[c] != null) campos[c] = texto(a[c], c === 'objeto' || c === 'observacoes' ? 4000 : 200)
      if (a.data_abertura) campos.data_abertura = dataIso(a.data_abertura, 'Data da sessão')
      for (const c of ['valor_estimado', 'valor_proposto']) if (a[c] != null && Number.isFinite(Number(a[c]))) campos[c] = Number(a[c])
      if (['baixa', 'media', 'alta'].includes(a.prioridade)) campos.prioridade = a.prioridade
      if (!Object.keys(campos).length) return { alterado: false, motivo: 'Nada para alterar.' }
      await rest(ctx, `processos?id=eq.${p.id}&org_id=eq.${ctx.org}`, { metodo: 'PATCH', corpo: campos })
      return { alterado: true, processo: resumo(p), campos }
    },
  },
  {
    nome: 'anotar_processo', descricao: 'Registra uma anotação no histórico do processo.',
    parametros: obj({ processo_id: s('id do processo'), texto: s('Texto da anotação') }, ['processo_id', 'texto']),
    async executar(a, ctx) {
      const p = await processo(ctx, a.processo_id)
      const t = texto(a.texto, 4000)
      await rest(ctx, 'processo_eventos', { metodo: 'POST', corpo: { org_id: ctx.org, processo_id: p.id, tipo: 'nota', titulo: t.slice(0, 120), descricao: t, origem: 'agente' } })
      return { anotado: true, processo: resumo(p) }
    },
  },
  {
    nome: 'criar_prazo', descricao: 'Cria um prazo/compromisso na agenda (com ou sem processo).',
    parametros: obj({ titulo: s('Título'), data_hora: s('Data e hora (ISO, horário de Brasília -03:00)'), tipo: s('Tipo', { enum: TIPOS_PRAZO }), processo_id: s('id do processo (opcional)') }, ['titulo', 'data_hora']),
    async executar(a, ctx) {
      const p = a.processo_id ? await processo(ctx, a.processo_id) : null
      const [z] = await rest(ctx, 'prazos', { metodo: 'POST', representacao: true, corpo: { org_id: ctx.org, titulo: texto(a.titulo, 300), data_hora: dataIso(a.data_hora, 'Data do prazo'), tipo: TIPOS_PRAZO.includes(a.tipo) ? a.tipo : 'outro', ...(p ? { processo_id: p.id, empresa_id: p.empresa_id } : {}), origem: 'agente' } })
      return { criado: true, prazo: { id: z.id, titulo: z.titulo, data_hora: z.data_hora }, abrir: '/app/prazos' }
    },
  },
  {
    nome: 'concluir_prazo', descricao: 'Marca um prazo como concluído.',
    parametros: obj({ prazo_id: s('id do prazo') }, ['prazo_id']),
    async executar(a, ctx) {
      await rest(ctx, `prazos?id=eq.${uuid(a.prazo_id, 'Prazo')}&org_id=eq.${ctx.org}`, { metodo: 'PATCH', corpo: { concluido: true, concluido_em: new Date().toISOString() } })
      return { concluido: true }
    },
  },
  {
    nome: 'criar_tarefa', descricao: 'Cria uma tarefa (com ou sem processo).',
    parametros: obj({ titulo: s('Título'), descricao: s('Detalhes'), vencimento: s('Vencimento (ISO, opcional)'), processo_id: s('id do processo (opcional)') }, ['titulo']),
    async executar(a, ctx) {
      const p = a.processo_id ? await processo(ctx, a.processo_id) : null
      const [t] = await rest(ctx, 'tarefas', { metodo: 'POST', representacao: true, corpo: { org_id: ctx.org, titulo: texto(a.titulo, 300), ...(a.descricao ? { descricao: texto(a.descricao, 4000) } : {}), ...(a.vencimento ? { vencimento: dataIso(a.vencimento, 'Vencimento') } : {}), ...(p ? { processo_id: p.id } : {}) } })
      return { criada: true, tarefa: { id: t.id, titulo: t.titulo }, abrir: p ? `/app/processos/${p.id}?aba=tarefas&tarefa=${t.id}` : `/app/tarefas?tarefa=${t.id}` }
    },
  },
  {
    nome: 'concluir_tarefa', descricao: 'Marca uma tarefa como concluída.',
    parametros: obj({ tarefa_id: s('id da tarefa') }, ['tarefa_id']),
    async executar(a, ctx) {
      await rest(ctx, `tarefas?id=eq.${uuid(a.tarefa_id, 'Tarefa')}&org_id=eq.${ctx.org}`, { metodo: 'PATCH', corpo: { status: 'concluida' } })
      return { concluida: true }
    },
  },
  {
    nome: 'abrir_tela', descricao: 'Abre uma tela do LicitaForce para o usuário (ex.: /app/processos/ID, /app/prazos, /app/oportunidades, /app/agentes).',
    parametros: obj({ rota: s('Endereço começando com /app/') }, ['rota']),
    async executar(a) {
      const rota = String(a.rota ?? '')
      if (!/^\/app(\/[A-Za-z0-9/_-]*)?(\?[\w=&%-]*)?$/.test(rota)) throw erro(400, 'Tela inválida.')
      return { abrir: rota }
    },
  },
  // ----- pedem confirmação na tela -----
  {
    nome: 'arquivar_processo', confirmar: true, descricao: 'Arquiva (ou desarquiva) um processo. Pede confirmação ao usuário.',
    parametros: obj({ processo_id: s('id do processo'), desarquivar: b('true para desarquivar') }, ['processo_id']),
    async descrever(a, ctx) { const p = await processo(ctx, a.processo_id); return `${a.desarquivar ? 'Desarquivar' : 'Arquivar'} o processo ${resumo(p)}` },
    async executar(a, ctx) {
      const p = await processo(ctx, a.processo_id)
      await rest(ctx, `processos?id=eq.${p.id}&org_id=eq.${ctx.org}`, { metodo: 'PATCH', corpo: { arquivado_em: a.desarquivar ? null : new Date().toISOString() } })
      return { feito: true, texto: `Processo ${a.desarquivar ? 'desarquivado' : 'arquivado'}: ${resumo(p)}.` }
    },
  },
  {
    nome: 'excluir_processo', confirmar: true, descricao: 'Exclui um processo e tudo dele (itens, prazos, documentos). Pede confirmação ao usuário.',
    parametros: obj({ processo_id: s('id do processo') }, ['processo_id']),
    async descrever(a, ctx) { const p = await processo(ctx, a.processo_id); return `Excluir de vez o processo ${resumo(p)} (itens, prazos e histórico junto)` },
    async executar(a, ctx) {
      const p = await processo(ctx, a.processo_id)
      await rest(ctx, `processos?id=eq.${p.id}&org_id=eq.${ctx.org}`, { metodo: 'DELETE' })
      return { feito: true, texto: `Processo excluído: ${resumo(p)}.` }
    },
  },
  {
    nome: 'excluir_prazo', confirmar: true, descricao: 'Exclui um prazo. Pede confirmação ao usuário.',
    parametros: obj({ prazo_id: s('id do prazo') }, ['prazo_id']),
    async descrever(a, ctx) { const [z] = await rest(ctx, `prazos?id=eq.${uuid(a.prazo_id, 'Prazo')}&org_id=eq.${ctx.org}&select=titulo,data_hora`); if (!z) throw erro(404, 'Prazo não encontrado.'); return `Excluir o prazo "${texto(z.titulo, 120)}"` },
    async executar(a, ctx) { await rest(ctx, `prazos?id=eq.${uuid(a.prazo_id, 'Prazo')}&org_id=eq.${ctx.org}`, { metodo: 'DELETE' }); return { feito: true, texto: 'Prazo excluído.' } },
  },
  {
    nome: 'excluir_tarefa', confirmar: true, descricao: 'Exclui uma tarefa. Pede confirmação ao usuário.',
    parametros: obj({ tarefa_id: s('id da tarefa') }, ['tarefa_id']),
    async descrever(a, ctx) { const [t] = await rest(ctx, `tarefas?id=eq.${uuid(a.tarefa_id, 'Tarefa')}&org_id=eq.${ctx.org}&select=titulo`); if (!t) throw erro(404, 'Tarefa não encontrada.'); return `Excluir a tarefa "${texto(t.titulo, 120)}"` },
    async executar(a, ctx) { await rest(ctx, `tarefas?id=eq.${uuid(a.tarefa_id, 'Tarefa')}&org_id=eq.${ctx.org}`, { metodo: 'DELETE' }); return { feito: true, texto: 'Tarefa excluída.' } },
  },
]
const POR_NOME = Object.fromEntries(FERRAMENTAS.map((f) => [f.nome, f]))

export const INSTRUCOES_ASSISTENTE = `
Você tem ferramentas para agir no LicitaForce com o login do usuário. Use-as sempre que ajudar: consulte antes de afirmar, crie prazos e tarefas quando o usuário pedir ou quando fizer sentido, e abra a tela certa com abrir_tela quando ele quiser ver algo.
- Para achar um processo pelo nome, use listar_processos antes de agir nele. Nunca invente ids.
- Datas: use o horário de Brasília (-03:00) e a data atual informada em <conta>.
- Ao prospectar, use buscar_oportunidades e apresente cada resultado com número da compra, órgão, município/UF, portal, valor, data de encerramento e link. Não substitua resultados reais por exemplos genéricos; quando faltar um dado, diga "não informado".
- Arquivar e excluir passam por confirmação do usuário na tela: chame a ferramenta e diga o que vai acontecer.
- Depois de agir, diga em poucas palavras o que foi feito.`

// ---------- formato de cada provedor ----------
const declaracoes = (ferramentas) => ferramentas.map((f) => ({ name: f.nome, description: f.descricao, parameters: f.parametros }))

// Gemini 3 em diante aceita o nível de raciocínio; os 2.x usam outro campo e ficam no padrão.
const RACIOCINIO_CURTO = /^gemini-(?:[3-9](?:\.\d+)?-flash(?:-lite)?|flash(?:-lite)?-latest)$/
const compativel = (provedor) => provedor === 'openai' || provedor === 'compativel'
const usoDe = (entrada, saida) => ({ entrada: Number.isSafeInteger(entrada) ? entrada : 0, saida: Number.isSafeInteger(saida) ? saida : 0 })

/**
 * Uma rodada com o provedor: devolve o texto, as chamadas de ferramenta e como guardar a resposta no histórico.
 * `semFerramentas` pede só o texto final. `compativel` é um serviço da fila no formato da OpenAI.
 */
async function rodada({ provedor, chave, modelo, sistema, historico, fetcher, ferramentas, maxTokens, semFerramentas, servico, rapida }) {
  if (provedor === 'anthropic') {
    const j = await chamar(fetcher, 'https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, max_tokens: maxTokens, system: sistema, tools: declaracoes(ferramentas).map((d) => ({ name: d.name, description: d.description, input_schema: d.parameters })), ...(semFerramentas ? { tool_choice: { type: 'none' } } : {}), messages: historico }),
    }, PROVEDORES.anthropic.nome)
    const blocos = j?.content ?? []
    return {
      uso: usoDe(j?.usage?.input_tokens, j?.usage?.output_tokens),
      texto: blocos.filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim(),
      chamadas: blocos.filter((x) => x.type === 'tool_use').map((x) => ({ id: x.id, nome: x.name, args: x.input ?? {} })),
      guardar: (resultados) => [{ role: 'assistant', content: blocos }, { role: 'user', content: resultados.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: JSON.stringify(r.resultado).slice(0, 30000) })) }],
    }
  }
  if (compativel(provedor)) {
    const j = await chamar(fetcher, `${servico?.base ?? 'https://api.openai.com/v1'}/chat/completions`, {
      method: 'POST', headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, [servico ? 'max_tokens' : 'max_completion_tokens']: maxTokens, messages: [{ role: 'system', content: sistema }, ...historico], tools: declaracoes(ferramentas).map((d) => ({ type: 'function', function: d })), ...(semFerramentas ? { tool_choice: 'none' } : {}) }),
    }, servico ? SERVICOS_FILA[servico.servico].nome : PROVEDORES.openai.nome)
    const msg = j?.choices?.[0]?.message ?? {}
    return {
      uso: usoDe(j?.usage?.prompt_tokens, j?.usage?.completion_tokens),
      texto: String(msg.content ?? msg.refusal ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(),
      chamadas: (msg.tool_calls ?? []).map((c) => { let args = {}; try { args = JSON.parse(c.function?.arguments || '{}') } catch { args = {} } return { id: c.id, nome: c.function?.name, args } }),
      guardar: (resultados) => [{ role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls }, ...resultados.map((r) => ({ role: 'tool', tool_call_id: r.id, content: JSON.stringify(r.resultado).slice(0, 30000) }))],
    }
  }
  if (provedor === 'google') {
    const j = await geminiGerar(fetcher, chave, modelo, {
      systemInstruction: { parts: [{ text: sistema }] }, contents: historico,
      tools: [{ functionDeclarations: declaracoes(ferramentas) }], ...(semFerramentas ? { toolConfig: { functionCallingConfig: { mode: 'NONE' } } } : {}), generationConfig: { maxOutputTokens: maxTokens, ...(rapida && RACIOCINIO_CURTO.test(modelo) ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}) },
    })
    const partes = j?.candidates?.[0]?.content?.parts ?? []
    return {
      uso: usoDe(j?.usageMetadata?.promptTokenCount, j?.usageMetadata?.candidatesTokenCount),
      texto: partes.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim(),
      chamadas: partes.filter((p) => p.functionCall).map((p, i) => ({ id: String(i), nome: p.functionCall.name, args: p.functionCall.args ?? {} })),
      guardar: (resultados) => [{ role: 'model', parts: partes }, { role: 'user', parts: resultados.map((r) => ({ functionResponse: { name: r.nome, response: { resultado: r.resultado } } })) }],
    }
  }
  throw erro(400, 'Provedor inválido')
}

/** Histórico inicial no formato do provedor (anexos vão na última mensagem do usuário). */
function historicoInicial(provedor, mensagens, anexos) {
  const lista = alternar(mensagens)
  const ultima = lista.length - 1
  if (provedor === 'anthropic') return lista.map((x, i) => ({ role: x.papel === 'ia' ? 'assistant' : 'user', content: i === ultima && anexos.length ? partesAnthropic(x.texto, anexos) : x.texto }))
  if (compativel(provedor)) return lista.map((x, i) => ({ role: x.papel === 'ia' ? 'assistant' : 'user', content: i === ultima && anexos.length ? partesOpenAI(x.texto, anexos) : x.texto }))
  return lista.map((x, i) => ({ role: x.papel === 'ia' ? 'model' : 'user', parts: i === ultima && anexos.length ? partesGemini(x.texto, anexos) : [{ text: x.texto }] }))
}

/** Executa uma ferramenta (as de confirmação só depois que o usuário confirma na tela). */
export async function executarFerramenta(nome, args, ctx) {
  const f = POR_NOME[nome]
  if (!f) throw erro(400, `Ferramenta desconhecida: ${nome}`)
  return f.executar(args ?? {}, ctx)
}

/**
 * Conversa com ferramentas: a IA pede ferramentas, o servidor executa e devolve o resultado, até a resposta final
 * (no máximo `maxPassos` rodadas). Uma ferramenta de confirmação interrompe e volta como `pendente`.
 * `encerrar` pede, na última rodada, uma resposta só em texto. Na fila de IAs, a próxima assume se uma falhar.
 */
export async function rodarAssistente(pedido) {
  if (pedido.propria.provedor !== 'fila') return conversarComFerramentas(pedido)
  return naFila(lerFila(pedido.propria.chave), (e) => conversarComFerramentas({ ...pedido,
    propria: e.servico === 'google' ? { provedor: 'google', chave: e.chave, modelo: e.modelo } : { provedor: 'compativel', chave: e.chave, modelo: e.modelo, servico: e } }))
}

/** Raciocínio de outro modelo não vale no próximo: a documentação do Gemini pede este marcador no lugar. */
const semAssinaturas = (historico) => historico.map((c) => ({ ...c, parts: c.parts.map(({ thoughtSignature: _t, ...p }) => p.functionCall ? { ...p, thoughtSignature: 'skip_thought_signature_validator' } : p) }))

/**
 * Primeiro modelo que responder ganha. Se um demora mais que `reserva` ms ou falha, o próximo começa; quem perde é
 * interrompido. Modelo com cota esgotada ou indisponível sai da lista; os sobrecarregados ganham nova volta.
 */
export function corrida({ modelos, prazo, reserva = 6000, voltas = 3, pausa = 800 }, fazer) {
  return new Promise((ok, falhar) => {
    const ativos = new Set(), fora = new Set(), relogios = new Set()
    let fila = [...modelos], volta = 1, ultimo = null, fim = false
    const depois = (ms, f) => { if (!Number.isFinite(ms)) return; const t = setTimeout(() => { relogios.delete(t); f() }, ms); relogios.add(t) }
    const encerrar = (f, v) => { if (fim) return; fim = true; for (const t of relogios) clearTimeout(t); for (const c of ativos) c.abort(); f(v) }
    const lancar = () => {
      if (fim || ativos.size >= 3) return
      const m = fila.shift()
      if (m === undefined) {
        if (ativos.size) return
        fila = modelos.filter((x) => !fora.has(x))
        if (!fila.length || ++volta > voltas) return encerrar(falhar, ultimo ?? erro(503, 'A IA não respondeu.'))
        return depois(pausa * volta, lancar)
      }
      const c = new AbortController()
      ativos.add(c)
      depois(reserva, () => { if (ativos.has(c)) lancar() })
      fazer(m, c.signal).then((v) => encerrar(ok, v), (e) => {
        ativos.delete(c)
        if (fim) return
        ultimo = e
        if (e?.recusada) return encerrar(falhar, e)
        if (!e?.sobrecarga || e.cota || e.indisponivel) fora.add(m)
        lancar()
      })
    }
    depois(Math.max(1, prazo), () => encerrar(falhar, Object.assign(erro(504, 'A IA demorou demais para responder.'), { sobrecarga: true, tempo: true })))
    lancar()
  })
}

async function conversarComFerramentas({ propria, sistema, mensagens, anexos = [], ctx, fetcher = fetch, maxPassos = 6, maxTokens = 4000, pausa, prazoTotal, encerrar = false, ferramentas = FERRAMENTAS }) {
  const porNome = ferramentas === FERRAMENTAS ? POR_NOME : Object.fromEntries(ferramentas.map((f) => [f.nome, f]))
  const base = { provedor: propria.provedor, chave: propria.chave, sistema, fetcher, ferramentas, maxTokens, servico: propria.servico }
  const m0 = propria.servico || MODELO_VALIDO.test(propria.modelo ?? '') ? propria.modelo : PROVEDORES[propria.provedor]?.modeloPadrao
  const historico = historicoInicial(propria.provedor, mensagens, anexos)
  const modelos = [...new Set([m0, ...(propria.servico ? [] : ordenarParaTeste(propria.provedor, propria.modelosPermitidos ?? []))])]
  const fim = Date.now() + (prazoTotal ?? 0)
  const passada = async (semFerramentas) => {
    if (!encerrar) return { r: await rodada({ ...base, modelo, historico, semFerramentas }), modelo }
    return corrida({ modelos: [modelo, ...modelos.filter((m) => m !== modelo)], prazo: fim - Date.now(), pausa,
      // Só o Gemini corre em paralelo; nos provedores pagos, um modelo por vez.
      reserva: propria.provedor === 'google' ? 6000 : Infinity, voltas: propria.servico ? 1 : 3 }, async (m, signal) => {
      const r = await rodada({ ...base, rapida: true, modelo: m, historico: propria.provedor === 'google' && m !== modelo ? semAssinaturas(historico) : historico, semFerramentas,
        fetcher: (u, op = {}) => fetcher(u, { ...op, signal: op.signal ? AbortSignal.any([op.signal, signal]) : signal }) })
      // Resposta vazia (sem texto e sem ferramenta) acontece no Gemini; outra tentativa costuma resolver.
      if (!r.texto && !r.chamadas.length) throw Object.assign(erro(503, 'A IA devolveu uma resposta vazia.'), { sobrecarga: true, vazia: true })
      return { r, modelo: m }
    })
  }
  let modelo = m0
  let r
  if (encerrar) ({ r, modelo } = await passada(false))
  else if (propria.servico) r = await rodada({ ...base, modelo, historico })
  // A primeira rodada escolhe um modelo que responde (troca se o salvo estiver com limite ou fora do ar).
  else ({ r, modeloUsado: modelo } = await comAlternativa({ provedor: propria.provedor, chave: propria.chave, modelo: m0, fetcher, pausa, modelosPermitidos: propria.modelosPermitidos }, async (mm) => ({ r: await rodada({ ...base, modelo: mm, historico }) })))
  const uso = { ...r.uso }
  const acoes = []
  const links = []
  const oportunidades = []
  let abrir = null
  for (let passo = 0; passo < maxPassos && r.chamadas.length; passo++) {
    const resultados = []
    for (const c of r.chamadas.slice(0, 6)) {
      const f = porNome[c.nome]
      if (f?.confirmar) {
        // Arquivar/excluir: não executa; volta para a tela pedir confirmação.
        let descricao
        try { descricao = await f.descrever(c.args, ctx) } catch (e) { resultados.push({ ...c, resultado: { erro: e.message } }); continue }
        return { texto: r.texto || `Para continuar, confirme: ${descricao}.`, acoes, abrir, links, modelo, trocouModelo: modelo !== m0 ? modelo : null, pendente: { ferramenta: c.nome, args: c.args, descricao } }
      }
      let resultado
      try { resultado = f ? await f.executar(c.args ?? {}, ctx) : { erro: `Ferramenta desconhecida: ${c.nome}` } } catch (e) { resultado = { erro: e.message } }
      // abrir_tela navega na hora; nas outras ferramentas o endereço vira um link na resposta.
      if (c.nome === 'abrir_tela' && resultado?.abrir) abrir = resultado.abrir
      else if (resultado?.abrir && links.length < 6 && !links.includes(resultado.abrir)) links.push(resultado.abrir)
      acoes.push({ ferramenta: c.nome, ok: !resultado?.erro, ...(resultado?.erro ? { erro: resultado.erro } : {}) })
      if (c.nome === 'buscar_oportunidades' && !resultado?.erro) {
        for (const o of resultado.oportunidades ?? []) if (o.controle && !oportunidades.some((x) => x.controle === o.controle) && oportunidades.length < 20) oportunidades.push(o)
      }
      resultados.push({ ...c, resultado })
    }
    historico.push(...r.guardar(resultados))
    const anterior = modelo
    ;({ r, modelo } = await passada(encerrar && passo === maxPassos - 1))
    if (modelo !== anterior && propria.provedor === 'google') historico.splice(0, historico.length, ...semAssinaturas(historico))
    uso.entrada += r.uso.entrada; uso.saida += r.uso.saida
  }
  return { texto: r.texto, uso, acoes, abrir, links, oportunidades, modelo, trocouModelo: modelo !== m0 ? modelo : null, pendente: null }
}
