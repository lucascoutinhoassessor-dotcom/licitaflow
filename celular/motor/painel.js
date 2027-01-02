import { consultarPaginaDeAvisos, criarRepasseDoSino, modoDeRepasse } from './repasse-avisos.js'

// App LicitaForce para Android: tela e motor do vigia. Roda num WebView do próprio app, aberto em
// https://licitaforce.com.br/celular/ (a mesma origem do site, então a conta do LicitaForce é a mesma).
//
// O app (Kotlin, celular/android) guarda dois WebViews num serviço em primeiro plano:
//  - este painel, que fala com o LicitaForce (Supabase) e decide o que ler;
//  - o Compras.gov.br logado pelo próprio cliente, onde o código de leitura roda com o token da página.
// O token do portal nunca sai do WebView do portal: só o corpo das respostas volta para cá.
//
// Ponte com o app (window.LFNativo): versao, nomeAparelho, portalLogado, lerPortal(id, codigo), abrirPortal,
// notificar(titulo, texto, tag), status(texto), vigiaLigado, ligarVigia(sim), bateriaLiberada, pedirBateria,
// abrirSite(url), permissoes() (JSON), abrirAjuste(qual), temAppLicitaforce(). A 1.2.10 acrescenta solicitarAjuste(qual)
// e chama lfCelular.resultadoAjuste(qual, abriu) e lfCelular.ajustesMudaram() quando a permissão é conferida.
import { createClient } from '@supabase/supabase-js'
import * as L from './logica.js'
import { carregarCentralDoVigia } from './central-avisos.js'
import { abrirPortalPelaPonte } from './abrir-portal.js'
import { prepararChecklistVigia } from './checklist-vigia.js'
import { chaveUltimaLeitura, confirmarSinalDeLeitura, criarCicloVigia, criarPublicacaoDeLeitura, estadoPortal } from './ciclo-vigia.js'
import conexao from '../../desktop/src/conexao.cjs'
import { criarRetomadaPortal } from './retomar-portal.js'

/* global __SUPABASE_URL__, __SUPABASE_ANON__, __VERSAO_APP__, __REVISAO_PAINEL__, __CODIGO_APK_VIGIA__ */
const CFG = { url: __SUPABASE_URL__, anon: __SUPABASE_ANON__, versaoApp: __VERSAO_APP__ }
export const LINK_APK = 'https://licitaforce.com.br/baixar/sentinela.apk'
const SITE = 'https://licitaforce.com.br'

const nativo = typeof window !== 'undefined' ? window.LFNativo ?? null : null
const sb = CFG.url && CFG.anon ? createClient(CFG.url, CFG.anon, { global: { fetch: conexao.criarFetchComLimite() }, auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } }) : null

const $ = (id) => document.getElementById(id)
const agoraISO = () => new Date().toISOString()
const ler = (k, padrao) => { try { const v = localStorage.getItem('lf-celular:' + k); return v ? JSON.parse(v) : padrao } catch { return padrao } }
const gravar = (k, v) => { try { localStorage.setItem('lf-celular:' + k, JSON.stringify(v)) } catch { /* sem espaço: tenta no próximo ciclo */ } }

const st = {
  usuario: null, orgs: [], org: null, empresas: [], aparelhoId: null, vigia: null,
  status: 'Preparando…', erro: '', alvos: null, logadoAntes: false, loginRecusado: false, leituraFalhou: false, erroSinal: '',
}

// ---------- ponte com o portal ----------
const pedidos = new Map()
function lerNoPortal(codigo, ms = 45_000) {
  if (!nativo || !codigo) return Promise.resolve(null)
  const id = crypto.randomUUID()
  return new Promise((resolve) => {
    const relogio = setTimeout(() => { pedidos.delete(id); resolve(null) }, ms)
    pedidos.set(id, { resolve, relogio })
    nativo.lerPortal(id, codigo)
  })
}
function respostaPortal(id, json) {
  const p = pedidos.get(id)
  if (!p) return
  pedidos.delete(id); clearTimeout(p.relogio)
  let r = null
  try { r = JSON.parse(json) } catch { r = null }
  p.resolve(Array.isArray(r) ? r : null)
}

// ---------- conta e organização ----------
async function carregarConta() {
  const { data: { session }, error } = await sb.auth.getSession()
  if (error) throw new Error(conexao.mensagemErroDeConexao(error) ?? 'Não foi possível verificar a conta do LicitaForce agora.')
  if (st.usuario?.id !== session?.user?.id) {
    st.orgs = []; st.org = null; st.empresas = []
    limparCentral()
  }
  st.usuario = session?.user ?? null
  if (!st.usuario) { st.orgs = []; st.org = null; return }
  if (!st.orgs.length) {
    const usuario = st.usuario.id
    const { data, error } = await sb.from('memberships').select('org_id, organizations(nome)').eq('user_id', st.usuario.id)
    if (st.usuario?.id !== usuario) return
    if (error) throw new Error('Não foi possível carregar a sua empresa no LicitaForce.')
    st.orgs = (data ?? []).map((m) => ({ id: m.org_id, nome: m.organizations?.nome ?? 'Empresa' }))
  }
  const escolhida = ler('org', null)
  st.org = st.orgs.find((o) => o.id === escolhida) ?? st.orgs[0] ?? null
  if (st.org && !st.empresas.length) {
    const { data } = await sb.from('empresas').select('cnpj, razao_social, nome_fantasia').eq('org_id', st.org.id)
    st.empresas = data ?? []
  }
}

// ---------- ciclo do vigia (o app chama a cada minuto) ----------
// O portal pode demorar vários minutos. Manter o sinal separado evita expirar o aparelho por lentidão
// de uma leitura local, sem iniciar duas leituras do portal ou publicar um sinal de leitura que não ocorreu.
const nomeAparelho = () => String(nativo.nomeAparelho?.() ?? 'Celular Android').slice(0, 80)
const publicacaoLeitura = criarPublicacaoDeLeitura(async ({ org, usuario, nome, aparelho, lidaEm, leituraConfirmada }) => {
  const logado = !!nativo.portalLogado?.()
  const versao = String(nativo.versao?.() ?? '').slice(0, 20) || null
  const ajustes = lerAjustes()
  const estado = { ...estadoPortal(logado, leituraConfirmada ? false : st.loginRecusado, leituraConfirmada ? false : st.leituraFalhou), celular: true, ...(lidaEm ? { ultima_leitura_confirmada_em: lidaEm } : {}), ...(ajustes ? { ajustes: { bateria: ajustes.bateria, notificacoes: ajustes.notificacoes, sobrepor: ajustes.sobrepor } } : {}) }
  try { if (nativo.diagnosticoVigia) estado.execucao = JSON.parse(nativo.diagnosticoVigia()) } catch { /* versões antigas não oferecem diagnóstico */ }
  if (st.sessaoPortal) estado.sessao_portal = st.sessaoPortal
  const tabela = sb.from('pav_computadores')
  const registro = aparelho
    ? tabela.update({ estado }).eq('org_id', org).eq('user_id', usuario).eq('id', aparelho).eq('nome', nome).eq('tipo', 'android')
    : tabela.upsert({ org_id: org, user_id: usuario, nome, tipo: 'android', versao, sinal_em: agoraISO(), estado }, { onConflict: 'org_id,user_id,nome' })
  const cancelador = new AbortController()
  const relogio = setTimeout(() => cancelador.abort(), 15_000)
  try {
    const { data: ap, error } = await registro.select('id').abortSignal(cancelador.signal).maybeSingle()
    if (error) throw new Error(/liberad|permiss|policy/i.test(error.message) ? 'O Pregão ao Vivo não está liberado no plano desta empresa.' : 'Sem conexão com o LicitaForce agora.')
    return ap
  } finally { clearTimeout(relogio) }
})

async function sinalizar() {
  if (!sb || !nativo) return null
  await carregarConta()
  if (!st.usuario || !st.org) { mudarStatus('Entre na sua conta do LicitaForce para o celular vigiar.'); return null }
  const orgId = st.org.id, usuario = st.usuario.id
  const vigente = () => nativo.vigiaLigado?.() && st.org?.id === orgId && st.usuario?.id === usuario
  const ap = await publicacaoLeitura({ org: orgId, usuario, nome: nomeAparelho(), vigente })
  if (!ap?.id || !vigente()) return null
  nativo.sinalConfirmado?.()
  st.erroSinal = ''
  st.aparelhoId = ap.id
  return { orgId, logado: !!nativo.portalLogado?.() }
}

async function acompanhar({ orgId, logado }) {
  const { data: v, error } = await sb.rpc('pav_vigia', { p_org: orgId })
  if (!nativo.vigiaLigado?.() || st.org?.id !== orgId) return
  if (error) throw new Error('Não foi possível confirmar qual aparelho está vigiando.')
  st.vigia = v ?? null
  await repassarAvisos().catch(() => undefined)
  if (!nativo.vigiaLigado?.() || st.org?.id !== orgId) return
  if (!logado) {
    if (st.logadoAntes) sessaoCaiu()
    else mudarStatus('Entre no Compras.gov.br para o celular vigiar.')
    return
  }
  st.logadoAntes = !st.loginRecusado
  // Mantém a sessão do portal viva também de reserva: quando o celular assumir, o login ainda vale.
  if (await manterSessao() === 'recusada') return
  if (!nativo.vigiaLigado?.() || st.org?.id !== orgId) return
  if (st.vigia?.eleito && st.vigia.eleito.id !== st.aparelhoId) {
    // De reserva o celular não lê; uma falha antiga não pode deixá-lo "sem login" no site para sempre.
    // Se ele assumir e a leitura falhar de novo, lerCompras volta a marcar a falha.
    st.leituraFalhou = false
    mudarStatus(`De reserva: ${st.vigia.eleito.tipo === 'computador' ? 'o computador' : 'o aparelho'} ${st.vigia.eleito.nome} foi selecionado para vigiar. O celular assume se ele ficar indisponível.`)
    return
  }
  await lerCompras()
  st.erro = ''
}

const ciclo = criarCicloVigia({
  sinalizar, acompanhar, concluir: () => { desenhar(); void atualizarCentral() },
  erroSinal: (e) => { st.erroSinal = conexao.mensagemErroDeConexao(e) ?? e?.message ?? String(e) },
  erroLeitura: (e) => { st.erro = conexao.mensagemErroDeConexao(e) ?? e?.message ?? String(e); mudarStatus(st.erro) },
})

const portalMudou = criarRetomadaPortal({
  logado: () => nativo?.portalLogado?.(),
  atualizar: () => desenhar(),
  retomar: () => {
    st.loginRecusado = false
    st.logadoAntes = true
    st.erro = ''
    mudarStatus('Login reconhecido no Compras.gov.br. Aguardando a confirmação da leitura.')
    void ciclo()
  },
})

async function lerCompras() {
  const org = st.org.id
  const usuario = st.usuario.id
  const aparelho = st.aparelhoId
  const emVigia = () => nativo.vigiaLigado?.() && st.org?.id === org && st.usuario?.id === usuario && st.aparelhoId === aparelho
  const enviar = (alvo, eventos) => gravarEventos(alvo, eventos, { org, aparelho, emVigia })
  const [canais, sessoes] = await Promise.all([
    sb.rpc('sentinela_canais', { p_org: org }),
    sb.from('pav_sessoes').select('chave, portal, situacao, titulo, itens_monitorados').eq('org_id', org).eq('portal', 'comprasgov'),
  ])
  if (!emVigia()) return
  if (canais.error || sessoes.error) throw new Error('Sem conexão com o LicitaForce agora.')
  const alvos = L.alvosDe(canais.data, sessoes.data)
  st.alvos = alvos.length
  if (!alvos.length) { mudarStatus('Nenhum pregão do Compras.gov.br monitorado agora.'); return }
  const agora = new Date()
  const estado = ler('estado:' + org, { modelo: null, compras: {} })
  estado.compras = L.limparEstado(estado.compras, agora)
  const ctx = { empresas: st.empresas, agora }
  const avisarPausa = () => {
    if (L.leituraVencida(ler(chaveUltimaLeitura(usuario, org), null))) st.leituraFalhou = true
    mudarStatus(`O Compras.gov.br limitou as consultas. O celular volta a ler sozinho às ${new Date(estado.pausa.ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`)
  }
  if (L.emPausa(estado.pausa)) { avisarPausa(); return }
  // O portal limitou: guarda o que já foi lido desta compra, sem contar falha dela, e para a rodada inteira.
  const pausar = (alvo, ant, r) => {
    estado.pausa = L.novaPausa(estado.pausa, r)
    estado.compras[alvo.chave] = ant
    gravar('estado:' + org, estado)
    void registrarPausa(alvo, estado.pausa, { org, usuario, aparelho })
    avisarPausa()
  }
  let tentativas = 0, confirmadas = 0, portalInvalido = false, falhaLicitaForce = false
  for (const alvo of L.devidosDe(alvos, estado.compras, agora, L.porCiclo(estado.pausa))) {
    if (!emVigia()) return
    tentativas++
    const ant = { ...(estado.compras[alvo.chave] ?? {}) }
    try {
      if (L.quadroDevido(ant, agora)) {
        const r = await lerNoPortal(L.codigoQuadro(alvo))
        if (!emVigia()) return
        if (L.sessaoRecusada(r)) return sessaoCaiu()
        const q = r && L.lerQuadro(r, ant, ctx)
        if (q?.eventos.length) await enviar(alvo, q.eventos)
        if (!emVigia()) return
        Object.assign(ant, { quadroLidoEm: agora.getTime() }, q ? { quadroVistos: q.quadroVistos, quadroPerguntas: q.quadroPerguntas } : {})
        if (L.portalLimitou(r)) return pausar(alvo, ant, r)
      }
      if (alvo.itens.length && L.itensDevidos(ant, agora)) {
        const r = await lerNoPortal(L.codigoItens(alvo))
        if (!emVigia()) return
        if (L.sessaoRecusada(r)) return sessaoCaiu()
        const it = r && L.lerItens(r, ant, { ...ctx, chave: alvo.chave })
        if (it?.eventos.length) await enviar(alvo, it.eventos)
        if (!emVigia()) return
        Object.assign(ant, { itensLidoEm: agora.getTime() }, it ? { itens: it.itens } : {})
        if (L.portalLimitou(r)) return pausar(alvo, ant, r)
      }
      let lido = null, limitado = null
      const tentados = []
      for (const modelo of L.modelosChat(estado.modelo)) {
        const r = await lerNoPortal(L.codigoChat(modelo, alvo))
        if (!emVigia()) return
        if (L.sessaoRecusada(r)) return sessaoCaiu()
        tentados.push({ modelo, r })
        lido = r && L.lerChat(r, ant, { ...ctx, vazioVale: L.vazioValeChat(modelo, estado.modelo, tentados) })
        if (L.portalLimitou(r)) limitado = r
        if (lido) estado.modelo = modelo
        // Com o limite atingido não adianta testar o outro endereço.
        if (lido || limitado) break
      }
      if (!lido && limitado) return pausar(alvo, ant, limitado)
      if (!lido) void registrarFalhaChat(alvo, tentados, { org, usuario, aparelho })
      if (lido) {
        const lidaEm = agoraISO()
        if (lido.novos.length) await enviar(alvo, lido.novos)
        if (!emVigia()) return
        Object.assign(ant, { lidoEm: agora.getTime(), falhas: 0, vistos: lido.vistos })
        await confirmarSinalDeLeitura({
          obterSessao: () => sessaoDe(alvo, org, aparelho, emVigia),
          registrarSinal: (sessaoId) => marcarLeitura(alvo, sessaoId, org, aparelho),
          registrarAparelho: async () => {
            const ap = await publicacaoLeitura({ org, usuario, nome: nomeAparelho(), aparelho, lidaEm, vigente: emVigia })
            return ap?.id === aparelho
          },
          vigente: emVigia,
        })
        if (!emVigia()) return
        confirmadas++
        st.loginRecusado = false
        st.logadoAntes = true
        st.leituraFalhou = false
        gravar(chaveUltimaLeitura(usuario, org), lidaEm)
        if (limitado) return pausar(alvo, ant, limitado)
        if (estado.pausa) estado.pausa = { ...estado.pausa, seguidas: 0 }
      } else {
        portalInvalido = true
        Object.assign(ant, { lidoEm: agora.getTime(), falhas: (ant.falhas ?? 0) + 1 })
      }
      estado.compras[alvo.chave] = ant
    } catch {
      if (!emVigia()) return
      falhaLicitaForce = true
      // O LicitaForce não confirmou: os vistos não avançam e a próxima leitura manda de novo (sem duplicar no banco).
      estado.compras[alvo.chave] = { ...(estado.compras[alvo.chave] ?? {}), lidoEm: agora.getTime(), falhas: (ant.falhas ?? 0) + 1 }
    }
    gravar('estado:' + org, estado)
  }
  // Uma compra que não respondeu não derruba o aparelho: ele só deixa de valer como vigia quando nenhuma compra
  // foi lida há mais de 10 minutos (cada falha continua espaçando a leitura daquela compra).
  if (tentativas && !confirmadas && L.leituraVencida(ler(chaveUltimaLeitura(usuario, org), null))) st.leituraFalhou = true
  if (st.loginRecusado) { mudarStatus('O Compras.gov.br encerrou o login. Entre de novo no portal.'); return }
  if (st.leituraFalhou) {
    if (falhaLicitaForce) mudarStatus('O LicitaForce não confirmou o registro da leitura. O celular vai tentar de novo.')
    else if (portalInvalido) mudarStatus('O portal não devolveu um chat legível agora. O celular vai tentar de novo.')
    return
  }
  if (!confirmadas) { mudarStatus('Aguardando a próxima leitura confirmada do Compras.gov.br.'); return }
  mudarStatus(`Leitura confirmada no Compras.gov.br. Pregões configurados: ${alvos.length}.`)
}

// Falha de leitura do chat vai para o registro da conta no master (pav_registros), como no computador: no máximo
// uma vez a cada 10 minutos por compra. Só o formato da resposta (tipo, tamanho, campos), nunca o conteúdo.
const falhasRegistradas = new Map()
async function registrarFalhaChat(alvo, tentados, { org, usuario, aparelho }) {
  try {
    const agora = Date.now()
    if (agora - (falhasRegistradas.get(alvo.chave) ?? 0) < 10 * 60_000) return
    falhasRegistradas.set(alvo.chave, agora)
    const texto = ('celular: não leu o chat da compra ' + alvo.chave + ': ' + L.motivoFalhaCelular(tentados)).slice(0, 1000)
    const versao = String(nativo?.versao?.() ?? '').slice(0, 20) || null
    const impressao = crypto.randomUUID().replace(/-/g, '')
    await sb.rpc('pav_registrar', { p_org: org, p_registros: [{ org_id: org, user_id: usuario, versao, nivel: 'erro', tipo: 'vigia_chat', portal: 'comprasgov', chave: alvo.chave, texto, dados: { aparelho, celular: true, painel: typeof __REVISAO_PAINEL__ === 'string' ? __REVISAO_PAINEL__ : '' }, quando: new Date(agora).toISOString(), impressao }] })
  } catch { /* registro é só diagnóstico */ }
}

// Limite do portal: um registro por pausa, como lentidão (não é defeito da leitura nem da compra).
async function registrarPausa(alvo, pausa, { org, usuario, aparelho }) {
  try {
    const versao = String(nativo?.versao?.() ?? '').slice(0, 20) || null
    const minutos = Math.round((pausa.ate - pausa.em) / 60_000)
    await sb.rpc('pav_registrar', { p_org: org, p_registros: [{ org_id: org, user_id: usuario, versao, nivel: 'lento', tipo: 'vigia_chat', portal: 'comprasgov', chave: alvo.chave, texto: `celular: o Compras.gov.br limitou as consultas (HTTP 429). Pausa de ${minutos} min; volta sozinho.`, dados: { aparelho, celular: true, seguidas: pausa.seguidas }, quando: new Date(pausa.em).toISOString(), impressao: crypto.randomUUID().replace(/-/g, '') }] })
  } catch { /* registro é só diagnóstico */ }
}

async function sessaoDe(alvo, org, aparelho, emVigia) {
  if (!emVigia()) return null
  const { error } = await sb.from('pav_sessoes')
    .upsert({ org_id: org, portal: 'comprasgov', chave: alvo.chave, titulo: (alvo.titulo ?? L.tituloDaChave(alvo.chave)).slice(0, 300), situacao: 'vigia', computador_id: aparelho, sinal_em: agoraISO() }, { onConflict: 'org_id,portal,chave', ignoreDuplicates: true })
  if (!emVigia()) return null
  if (error) throw new Error('Não foi possível registrar a compra no LicitaForce.')
  const { data, error: e2 } = await sb.from('pav_sessoes').select('id, situacao').eq('org_id', org).eq('portal', 'comprasgov').eq('chave', alvo.chave).maybeSingle()
  if (!emVigia()) return null
  if (e2 || !data) throw new Error('Não foi possível registrar a compra no LicitaForce.')
  return data.situacao === 'vigia' || data.situacao === 'acompanhando' ? data : null
}

async function gravarEventos(alvo, eventos, { org, aparelho, emVigia }) {
  const s = await sessaoDe(alvo, org, aparelho, emVigia)
  if (!s || !emVigia()) return
  for (let i = 0; i < eventos.length; i += 100) {
    if (!emVigia()) return
    const lote = eventos.slice(i, i + 100).map((e) => ({ ...e, sessao_id: s.id, org_id: org }))
    const { error } = await sb.from('pav_eventos').upsert(lote, { onConflict: 'sessao_id,impressao', ignoreDuplicates: true })
    if (error) throw new Error('Não foi possível gravar a leitura no LicitaForce.')
  }
}

/** Sessão do vigia lida agora: o Sentinela mostra a compra como acompanhada por este aparelho. */
function marcarLeitura(alvo, sessaoId, org, aparelho) {
  return sb.from('pav_sessoes').update({ sinal_em: agoraISO(), computador_id: aparelho })
    .eq('id', sessaoId).eq('org_id', org).eq('portal', 'comprasgov').eq('chave', alvo.chave).eq('situacao', 'vigia')
    .select('id').maybeSingle()
}

const abrirPortal = () => abrirPortalPelaPonte(nativo, st.loginRecusado)

// Renova o token do Compras.gov.br antes de ele vencer (a página parada não renova sozinha). Só uma renovação recusada
// pelo portal encerra o login; sem resposta da página ou sem rede, a sessão fica como está.
let sessaoMantidaEm = 0
async function manterSessao() {
  if (st.loginRecusado || Date.now() - sessaoMantidaEm < L.INTERVALO_SESSAO - 5_000) return 'cedo'
  sessaoMantidaEm = Date.now()
  const r = await lerNoPortal(L.codigoManterSessao(), 30_000)
  if (!r) return 'sem_resposta'
  if (L.sessaoRecusada(r)) { sessaoCaiu(); return 'recusada' }
  st.sessaoPortal = { renovadaEm: r[0]?.renovou ? agoraISO() : st.sessaoPortal?.renovadaEm ?? null, venceEm: r[0]?.exp ? new Date(r[0].exp).toISOString() : null, refreshVenceEm: r[0]?.refreshExp ? new Date(r[0].refreshExp).toISOString() : null }
  return 'ok'
}

function sessaoCaiu() {
  const novaRecusa = !st.loginRecusado
  st.loginRecusado = true
  st.logadoAntes = false
  if (novaRecusa) nativo?.notificar?.('O Compras.gov.br encerrou o login no celular', 'Abra o LicitaForce Sentinela e entre de novo no Compras.gov.br para o celular continuar vigiando.', 'lf-portal')
  mudarStatus('O Compras.gov.br encerrou o login. Entre de novo no portal.')
}

// O Sentinela só replica avisos quando o app normal está ausente ou o Android nega a permissão global.
const repassarAvisos = criarRepasseDoSino({
  escopo: () => st.usuario?.id && st.org?.id && nativo?.vigiaLigado?.()
    ? { usuario: st.usuario.id, org: st.org.id } : null,
  modo: () => modoDeRepasse(nativo, lerAjustes()), ler, gravar, agora: agoraISO,
  consultar: (cursor) => consultarPaginaDeAvisos(sb, cursor),
  notificar: (titulo, mensagem, id) => nativo.notificar(titulo, mensagem, id),
})

// ---------- sino do usuário autenticado (somente leitura; não envia notificações) ----------
let avisoConsulta = null
let avisoRodada = 0
let avisoChave = null
let avisoMomento = 0

function limparCentral(fechar = true) {
  avisoRodada++
  avisoConsulta = null
  avisoChave = null
  avisoMomento = 0
  $('avisosTotal').hidden = true
  $('avisosLista').replaceChildren()
  $('avisosEstado').textContent = 'Consultando os avisos…'
  $('abrirAvisos').setAttribute('aria-label', 'Notificações')
  if (fechar && !$('avisos').hidden) mostrarPainelTopo(null)
}

async function atualizarCentral(forcar = false) {
  if (!sb || !nativo || (document.hidden && !nativo.vigiaLigado?.()) || !st.usuario || !st.org) return
  const usuario = st.usuario.id, org = st.org.id
  const chave = usuario + ':' + org
  if (avisoChave !== chave) { limparCentral(Boolean(avisoChave)); avisoChave = chave }
  if (avisoConsulta || (!forcar && Date.now() - avisoMomento < 60_000)) return
  const rodada = ++avisoRodada
  const atual = () => rodada === avisoRodada && st.usuario?.id === usuario && st.org?.id === org
  const consultadoEm = Date.now()
  avisoConsulta = carregarCentralDoVigia(sb, usuario, org)
  try {
    const dados = await avisoConsulta
    if (!atual()) return
    nativo.sincronizarAvisos?.(JSON.stringify({ org, usuario, nome: st.org.nome, naoLidas: dados.naoLidas, consultadoEm, orgUnica: st.orgs.length === 1 }))
    $('avisosTotal').textContent = dados.naoLidas > 99 ? '99+' : String(dados.naoLidas)
    $('avisosTotal').hidden = dados.naoLidas === 0
    $('abrirAvisos').setAttribute('aria-label', dados.naoLidas ? `Notificações, ${dados.naoLidas} não lidas` : 'Notificações')
    $('avisosEstado').textContent = dados.naoLidas
      ? 'Não lidas: ' + dados.naoLidas + (dados.naoLidas > dados.itens.length ? ' · Mostrando as mais recentes.' : '')
      : 'Você não tem avisos não lidos.'
    $('avisosLista').replaceChildren()
    for (const item of dados.itens) {
      const li = document.createElement('li')
      const titulo = document.createElement('strong')
      const texto = document.createElement('span')
      titulo.textContent = item.titulo
      texto.textContent = item.texto
      li.append(titulo, texto)
      $('avisosLista').append(li)
    }
  } catch {
    if (!atual()) return
    $('avisosTotal').hidden = true
    $('avisosLista').replaceChildren()
    $('abrirAvisos').setAttribute('aria-label', 'Notificações')
    $('avisosEstado').textContent = 'Não foi possível consultar os avisos. Feche e abra o sino para tentar novamente.'
  } finally {
    if (atual()) { avisoConsulta = null; avisoMomento = Date.now() }
  }
}

// ---------- ajustes do Android (Configurar o celular) ----------
function lerAjustes() {
  try { if (typeof nativo?.permissoes === 'function') return JSON.parse(nativo.permissoes() || '{}') } catch { /* app antigo */ }
  return null
}

function checklistAtual() {
  const p = lerAjustes()
  return prepararChecklistVigia({
    permissoes: p, bateriaLegada: nativo.bateriaLiberada?.(),
    portalLogado: !!nativo.portalLogado?.() && !st.loginRecusado,
    vigiaLigado: !!nativo.vigiaLigado?.(),
    inicioConferido: ler('inicioConfirmado', false),
  })
}

function desenharAjustes(checklist = checklistAtual()) {
  $('resumoAjustes').textContent = checklist.resumo
  const lista = $('ajustes')
  lista.replaceChildren()
  for (const i of checklist.itens) {
    const li = document.createElement('li')
    const txt = document.createElement('div')
    const t = document.createElement('strong'); t.textContent = i.titulo
    const e = document.createElement('span'); e.className = i.liberado === true ? 'feito' : i.urgente ? 'alerta' : 'mudo'; e.textContent = i.estado
    const b = document.createElement('button'); b.type = 'button'; b.className = 'secundario'
    b.dataset.ajuste = i.id
    b.textContent = 'Ver passos'
    b.setAttribute('aria-label', 'Ver passos para ' + i.titulo)
    b.addEventListener('click', () => abrirGuiaAjuste(i.id))
    txt.append(t, e); li.append(txt, b)
    lista.append(li)
  }
}

let ajusteEmFoco = null
let pedidoAjuste = null

function abrirGuiaAjuste(id) {
  const guia = $('guiaAjuste')
  ajusteEmFoco = id
  pedidoAjuste = null
  $('retornoGuiaAjuste').hidden = true
  desenharGuiaAjuste(checklistAtual())
  if (!guia.open) guia.showModal()
}

function fecharGuiaAjuste() {
  const guia = $('guiaAjuste')
  if (!guia.open) return false
  guia.close()
  return true
}

function acaoNativaAjuste(qual) {
  if (typeof nativo.solicitarAjuste === 'function') return () => {
    pedidoAjuste = qual
    $('retornoGuiaAjuste').hidden = true
    nativo.solicitarAjuste(qual)
  }
  if (typeof nativo.abrirAjuste === 'function') return () => nativo.abrirAjuste(qual === 'canal' ? 'notificacoes' : qual)
  if (qual === 'bateria' && typeof nativo.pedirBateria === 'function') return () => nativo.pedirBateria()
  return null
}

function definirBotaoGuia(id, texto, acao) {
  const botao = $(id)
  botao.hidden = !acao
  botao.textContent = acao ? texto : ''
  botao.onclick = acao
}

function desenharGuiaAjuste(checklist) {
  const i = checklist.itens.find((item) => item.id === ajusteEmFoco)
  if (!i) { fecharGuiaAjuste(); return }
  $('tituloGuiaAjuste').textContent = i.titulo
  $('estadoGuiaAjuste').textContent = i.estado
  $('passoGuiaAjuste').textContent = i.passo
  const solicitadoNativo = typeof nativo.solicitarAjuste === 'function'
  let texto = i.acao
  let acao = null
  if (i.confirmacaoManual) {
    texto = checklist.inicioConferido ? 'Desfazer conferência' : 'Já conferi neste aparelho'
    acao = () => { gravar('inicioConfirmado', !checklist.inicioConferido); desenhar() }
  } else if (i.id === 'portal' && (typeof nativo.abrirPortalModo === 'function' || typeof nativo.abrirPortal === 'function')) {
    acao = () => { fecharGuiaAjuste(); abrirPortal() }
  } else if (i.id === 'vigia') {
    acao = () => { fecharGuiaAjuste(); mostrarPainelTopo(null); $('botaoLigar').focus() }
  } else if (i.ajuste && i.liberado !== true) {
    acao = acaoNativaAjuste(i.ajuste)
    if (!solicitadoNativo && i.id === 'canal') texto = 'Abrir notificações no Android'
  }
  definirBotaoGuia('acaoGuiaAjuste', texto, acao)
  const alternativa = solicitadoNativo && i.alternativa ? acaoNativaAjuste(i.alternativa) : null
  definirBotaoGuia('alternativaGuiaAjuste', 'Abrir configurações do Android', alternativa)
  if (i.liberado === true) $('retornoGuiaAjuste').hidden = true
}

let orientadoPara = null

function orientarPendencias(checklist) {
  const dialogo = $('orientarAjustes')
  const chave = st.org ? st.usuario.id + ':' + st.org.id : null
  const pendentes = checklist.itens.filter((i) => i.urgente)
  if (!chave || !pendentes.length) {
    orientadoPara = null
    dialogo.close?.()
    return
  }
  // Dispensar um aviso não dispensa uma permissão revogada depois (nem outro conjunto de pendências).
  const conjunto = chave + ':' + pendentes.map((i) => i.id).sort().join(',')
  if (orientadoPara === conjunto && !dialogo.open) return
  if (document.hidden || $('guiaAjuste').open || typeof dialogo.showModal !== 'function') return
  const lista = $('ajustesPendentes')
  lista.replaceChildren(...pendentes.map((i) => {
    const li = document.createElement('li')
    li.textContent = i.titulo + ': ' + i.estado
    return li
  }))
  orientadoPara = conjunto
  if (!dialogo.open) dialogo.showModal()
}

function mudarStatus(texto) {
  st.status = texto
  try { nativo?.status?.(texto) } catch { /* app antigo */ }
}

// ---------- tela ----------
function maior(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i++) { if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) }
  return false
}

let apkVigiaPublicado = false
let ultimaConsultaAPK = 0

async function conferirAPKVigia() {
  const codigo = typeof __CODIGO_APK_VIGIA__ === 'number' ? __CODIGO_APK_VIGIA__ : null
  if (!nativo || !codigo || Date.now() - ultimaConsultaAPK < 60000) return
  ultimaConsultaAPK = Date.now()
  apkVigiaPublicado = false
  desenhar()
  try {
    const resposta = await fetch('/baixar/versoes.json', { cache: 'no-cache' })
    if (resposta.ok) apkVigiaPublicado = (await resposta.json())?.sentinela === codigo
  } catch { /* não anuncia o APK sem confirmação */ }
  desenhar()
}

function mostrarPainelTopo(id) {
  for (const [painel, botao] of [['avisos', 'abrirAvisos'], ['bateria', 'abrirAjustes']]) {
    $(painel).hidden = painel !== id
    $(botao).setAttribute('aria-expanded', String(painel === id))
  }
  if (id) window.scrollTo(0, 0)
}

function desenhar() {
  if (typeof document === 'undefined') return
  const logadoLF = !!st.usuario
  $('semApp').hidden = !!nativo
  $('entrar').hidden = !nativo || logadoLF
  $('painel').hidden = !nativo || !logadoLF
  const versao = String(nativo?.versao?.() ?? '').slice(0, 20)
  $('versao').textContent = versao ? `Vigia ${versao}` : ''
  $('versao').hidden = !versao
  $('nomePainel').hidden = !!versao
  $('atalhosPainel').hidden = !nativo || !logadoLF
  $('abrirAvisos').hidden = !st.org
  if (!nativo || !logadoLF) {
    mostrarPainelTopo(null)
    $('orientarAjustes').close?.()
    fecharGuiaAjuste()
    orientadoPara = null
    return
  }
  if (!st.org && !$('avisos').hidden) mostrarPainelTopo(null)
  $('atualizar').hidden = !(apkVigiaPublicado && CFG.versaoApp && versao && maior(CFG.versaoApp, versao))
  if (avisoChave && avisoChave !== st.usuario.id + ':' + st.org?.id) limparCentral()
  $('empresa').textContent = st.org?.nome ?? ''; $('empresa').title = st.org?.nome ?? ''
  const revisao = typeof __REVISAO_PAINEL__ === 'string' ? __REVISAO_PAINEL__ : ''
  $('revisaoPainel').textContent = revisao ? `Revisão do painel: ${revisao}` : ''
  $('revisaoPainel').hidden = !revisao
  const ligado = !!nativo.vigiaLigado?.()
  const portal = !!nativo.portalLogado?.() && !st.loginRecusado
  const eleito = st.vigia?.eleito
  const reserva = portal && eleito && eleito.id !== st.aparelhoId
  const leituraFalhou = st.leituraFalhou && !reserva
  const ultimaLeitura = st.org && ler(chaveUltimaLeitura(st.usuario.id, st.org.id), null)
  const leituraRecente = ultimaLeitura && Date.now() - new Date(ultimaLeitura).getTime() < 180_000
  $('selo').textContent = !ligado ? 'Vigia desligado' : st.erroSinal ? 'Sem sinal confirmado' : !portal ? 'Sem login no portal' : reserva ? 'De reserva' : leituraFalhou ? 'Leitura não confirmada' : st.alvos === 0 ? 'Sem pregões monitorados' : leituraRecente ? 'Leitura recente' : 'Aguardando leitura'
  $('selo').className = 'selo ' + (!ligado ? 'neutro' : st.erroSinal || !portal || leituraFalhou ? 'alerta' : reserva || !leituraRecente || !st.alvos ? 'azul' : 'ok')
  $('status').textContent = ligado ? (st.erroSinal || st.status) : 'Ligue o vigia para o celular acompanhar o Compras.gov.br quando o computador estiver desligado.'
  $('portal').textContent = portal ? 'Conectado ao Compras.gov.br' : 'Sem login no Compras.gov.br'
  $('portal').className = portal ? 'ok' : 'alerta'
  $('botaoPortal').textContent = portal ? 'Ver o Compras.gov.br' : 'Entrar no Compras.gov.br'
  $('botaoLigar').textContent = ligado ? 'Desligar o vigia' : 'Ligar o vigia'
  $('botaoLigar').className = ligado ? 'secundario' : ''
  const checklist = checklistAtual()
  if (!$('bateria').hidden && !$('ajustes').contains(document.activeElement)) desenharAjustes(checklist)
  if ($('guiaAjuste').open) desenharGuiaAjuste(checklist)
  orientarPendencias(checklist)
  $('ultima').textContent = ultimaLeitura ? `Última leitura confirmada pelo celular: ${new Date(ultimaLeitura).toLocaleString('pt-BR')}` : ''
  const lista = $('aparelhos'); lista.replaceChildren()
  for (const a of st.vigia?.dispositivos ?? []) {
    const li = document.createElement('li')
    const papel = a.id === eleito?.id ? 'selecionado para vigiar' : a.logado ? 'de reserva' : a.vivo ? 'ligado, indisponível para vigiar' : 'sem sinal recente'
    li.textContent = `${a.tipo === 'android' ? '📱' : '💻'} ${a.nome}${a.id === st.aparelhoId ? ' (este celular)' : ''}: ${papel}`
    lista.append(li)
  }
  $('erro').textContent = st.erroSinal || st.erro
  $('erro').hidden = !(st.erroSinal || st.erro)
}

async function entrar(ev) {
  ev.preventDefault()
  $('erroEntrar').textContent = ''
  $('botaoEntrar').disabled = true
  try {
    const { error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('senha').value })
    if (error) throw new Error(/invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : 'Não foi possível entrar agora. Confira a internet e tente de novo.')
    $('senha').value = ''
    st.orgs = []; st.empresas = []
    await ciclo()
  } catch (e) { $('erroEntrar').textContent = e.message } finally { $('botaoEntrar').disabled = false; desenhar() }
}

async function sair() {
  const botao = $('botaoSair')
  const aviso = $('erroSair')
  if (botao.disabled) return
  botao.disabled = true
  aviso.hidden = true
  try {
    nativo?.ligarVigia?.(false)
    // Encerra só este dispositivo, sem derrubar a sessão do LicitaForce nos outros aparelhos.
    const { error } = await sb.auth.signOut({ scope: 'local' })
    if (error) {
      const atual = await sb.auth.getSession()
      if (atual.error || atual.data?.session) throw error
    }
    limparCentral()
    st.usuario = null; st.orgs = []; st.org = null; st.empresas = []; st.vigia = null
    nativo?.limparAvisos?.()
    st.logadoAntes = false; st.loginRecusado = false; st.leituraFalhou = false; st.erroSinal = ''; st.erro = ''
  } catch {
    aviso.textContent = 'Não foi possível confirmar a saída. Confira a conexão e tente de novo.'
    aviso.hidden = false
  } finally {
    botao.disabled = false
    desenhar()
  }
}

function iniciar() {
  window.lfCelular = { ciclo: () => void ciclo(), respostaPortal, portalMudou,
    ajustesMudaram: () => desenhar(), fecharGuiaAjuste,
    resultadoAjuste: (qual, abriu) => {
      if (!$('guiaAjuste').open || qual !== pedidoAjuste) return
      desenhar()
      if (!abriu) {
        const retorno = $('retornoGuiaAjuste')
        retorno.textContent = 'O Android não abriu este ajuste. Siga os passos deste guia para conferir a permissão.'
        retorno.hidden = false
      }
    },
    // Mensagem do app durante a atualização (baixando, confirme a instalação, permissão pendente).
    avisoAtualizacao: (m) => { const b = $('botaoAtualizar'); b.textContent = 'Atualizar'; b.title = String(m); $('atualizarMsg').textContent = String(m) } }
  if (!sb) { $('semApp').hidden = false; $('semApp').textContent = 'Configuração do LicitaForce ausente nesta página.'; return }
  $('formEntrar').addEventListener('submit', (e) => void entrar(e))
  $('botaoPortal').addEventListener('click', abrirPortal)
  $('botaoLigar').addEventListener('click', () => { nativo?.ligarVigia?.(!nativo.vigiaLigado?.()); desenhar(); void ciclo() })
  $('abrirAvisos').addEventListener('click', () => {
    if (!st.org) return
    const abrir = $('avisos').hidden
    mostrarPainelTopo(abrir ? 'avisos' : null)
    if (abrir) void atualizarCentral(true)
  })
  $('abrirAjustes').addEventListener('click', () => {
    const abrir = $('bateria').hidden
    mostrarPainelTopo(abrir ? 'bateria' : null)
    if (abrir) desenharAjustes()
  })
  $('adiarAjustes').addEventListener('click', () => {
    $('orientarAjustes').close()
    $('abrirAjustes').focus()
  })
  $('verTutoriaisAjustes').addEventListener('click', () => {
    $('orientarAjustes').close()
    mostrarPainelTopo('bateria')
    const checklist = checklistAtual()
    desenharAjustes(checklist)
    const primeiro = checklist.itens.find((i) => i.urgente)
    const botao = $('ajustes').querySelector(`[data-ajuste="${primeiro?.id}"]`)
    ;(botao ?? $('abrirAjustes')).focus()
  })
  $('fecharGuiaAjuste').addEventListener('click', fecharGuiaAjuste)
  $('guiaAjuste').addEventListener('close', () => {
    if (!$('bateria').hidden) {
      const botao = $('ajustes').querySelector(`[data-ajuste="${ajusteEmFoco}"]`)
      ;(botao ?? $('abrirAjustes')).focus()
    }
    ajusteEmFoco = null
    pedidoAjuste = null
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('orientarAjustes').open || $('guiaAjuste').open) return
    const botao = !$('avisos').hidden ? 'abrirAvisos' : !$('bateria').hidden ? 'abrirAjustes' : null
    if (botao) { mostrarPainelTopo(null); $(botao).focus() }
  })
  $('botaoSite').addEventListener('click', () => nativo?.abrirSite?.(SITE + '/app/agentes/sentinela'))
  $('botaoSair').addEventListener('click', () => void sair())
  // App 1.0.1+ baixa e instala por ele mesmo; o 1.0.0 só sabe abrir o link no navegador.
  $('botaoAtualizar').addEventListener('click', () => (nativo?.atualizarApp ? nativo.atualizarApp() : nativo?.abrirSite?.(LINK_APK)))
  for (const a of document.querySelectorAll('[data-apk]')) a.setAttribute('href', LINK_APK)
  sb.auth.onAuthStateChange((_evento, sessao) => {
    if (sessao?.user?.id !== st.usuario?.id) {
      limparCentral()
      st.usuario = null; st.org = null; st.orgs = []; st.empresas = []
    }
    desenhar()
  })
  desenhar()
  void conferirAPKVigia()
  void ciclo()
  // Ao voltar para a tela, atualiza o que mostra (o app também chama o ciclo a cada minuto).
  const aoVoltar = () => { if (!document.hidden) { desenhar(); void atualizarCentral(); void conferirAPKVigia() } }
  document.addEventListener('visibilitychange', aoVoltar)
  window.addEventListener('focus', aoVoltar)
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar)
  else iniciar()
}
