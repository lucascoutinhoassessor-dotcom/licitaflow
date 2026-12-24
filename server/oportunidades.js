import { filtrarPortaisDaBusca, portaisDaOrganizacao } from './portais-oportunidades.js'
import {coberturaTurso} from './turso.js'
import { buscarAnuncios,coletarMercados,importarCaixa } from './mercados.js'
import { gunzipSync } from 'node:zlib'
// /api/oportunidades: a pesquisa antiga (que percorria a fonte externa) saiu; clientes antigos recebem 410.
// O mesmo endereço agora serve a base de editais no Turso (server/turso.js):
//   POST ?acao=turso-coletar   (pg_cron, cabeçalho x-coleta conferido no banco) → grava no Turso o que mudou no PNCP
//   GET  ?acao=turso-situacao  (master)                                          → conectado? quantos editais? última coleta
//   POST ?acao=turso-buscar    (usuário logado) {filtros, pagina}                → busca no mesmo formato do buscar_oportunidades
//   POST ?acao=turso-orgaos    (usuário logado) {filtros}                        → órgãos do filtro (só quando o seletor abre)
//   POST ?acao=turso-atas-registro (usuário logado, recurso liberado) {org, filtros, pagina} → atas de registro de preço vigentes
//   GET  ?acao=turso-itens&controle= (usuário logado)                            → itens guardados de um edital (reserva da página)
//   POST ?acao=turso-logs-registrar (usuário logado) {org, eventos}              → registro de uso, erros e lentidão (server/logs-uso.js)
//   GET  ?acao=turso-logs&tipo=&horas=&usuario=&busca=&antes= (master)         → logs de uso dos clientes
import { emCache, usuarioLogado, excedeuLimite } from './protecao.js'
import { consultarLogs, registrarLogs } from './logs-uso.js'
import { novoReparo } from './auditoria-coleta.js'
import { MODALIDADES_HISTORICO, BloqueioTurso, buscarTurso, clienteTurso, coletarRodada, CotaTurso, fetchPncp, FiltroInvalido, iminenciaPCPTurso, itensTurso, nivelConhecido, orgaosTurso, situacaoTurso } from './turso.js'
import { peloMenos } from './turso-cota.js'
import { MODALIDADES, comPrazoResumo, motivoResumo, perfilHoje, recorteResumoHoje, resumoHojeParcial } from './turso.js'
import { buscarAtas, coletarAtas } from './atas-registro-preco.js'
import { criarCacheResumoHoje } from './resumo-hoje-cache.js'
import { consultarPerfilComPrazo, consultarPerfilNaEspera } from './resumo-hoje-perfil-prazo.js'
import { criarCachePerfilHoje } from './resumo-hoje-perfil-cache.js'
import { listarItensPublicadosHoje } from './itens-publicados-hoje.js'

const cacheResumoHoje = criarCacheResumoHoje()

function recorteResumoAutorizado(q, estados = {}) {
  const { mods, portais } = recorteResumoHoje(q?.mods, q?.portais)
  const filtros = filtrarPortaisDaBusca({portais}, estados)
  const temConfiguracao = Object.keys(estados).some(k=>k.startsWith('modalidade-'))
  const autorizadas = MODALIDADES.filter(m=>!temConfiguracao || estados['modalidade-'+m]==='liberado')
  const modalidades = (mods.length?mods:autorizadas).filter(m=>autorizadas.includes(m)).sort((a,b)=>a-b)
  return {
    mods:modalidades.length && filtros.portais.length ? modalidades : [-1],
    portais:[...filtros.portais].sort(),
    excluirOrgaoCaixa:filtros.excluirOrgaoCaixa,
  }
}

async function rpcServico(fetcher, base, chave, nome, corpo) {
  const r = await fetcher(`${base}/rest/v1/rpc/${nome}`, { method: 'POST', headers: { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(10000) })
  return r.ok ? r.json().catch(() => null) : null
}

/** Sessão com e-mail (o registro de uso mostra quem foi). */
async function dadosDaSessao(base, anon, token, fetcher) {
  const r = await fetcher(`${base}/auth/v1/user`, { headers: { apikey: anon, Authorization: token }, signal: AbortSignal.timeout(10000) })
  if (!r.ok) return null
  const u = await r.json().catch(() => null)
  return typeof u?.id === 'string' ? { id: u.id, email: typeof u.email === 'string' ? u.email : null } : null
}

/** Uma rodada pela fila não é a atualização de toda a base. Confirme apenas o que o coletor leu. */
export function resultadoDaColetaManual(feitos) {
  const registros = Array.isArray(feitos) ? feitos : []
  const relevantes = registros.filter(r => r.etapa === 'atualizacao' || r.etapa === 'publicacoes-recentes')
  const lidas = relevantes.filter(r => Number.isInteger(r.pagina) && !r.erro && !r.pausado)
  const gravados = lidas.reduce((n, r) => n + (Number(r.gravados) || 0), 0)
  const motivo = registros.some(r => r.pausado) ? 'pausa' : registros.some(r => r.cota === 'parado' || r.pulada) ? 'cota' : relevantes.some(r => r.erro || r.invalidos) ? 'fonte' : !lidas.some(r => r.etapa === 'atualizacao') ? 'tempo' : null
  if (!lidas.length) return { p_estado: 'na_fila', p_motivo: motivo, p_gravados: 0 }
  return { p_estado: motivo ? 'parcial' : 'concluida', p_motivo: motivo, p_gravados: gravados }
}

function prepararJanelaEncerramento(filtros, estados) {
  if (filtros.situacao === 'publicacoes' || filtros.incluirEncerradosNoIntervalo !== true) return {}
  if (Object.keys(estados).some(k => k.startsWith('filtro-')) && estados['filtro-publicacao'] !== 'liberado')
    throw Object.assign(new Error('A consulta de intervalo não está liberada para esta organização.'), { status: 403 })
  if (Object.keys(estados).some(k => k.startsWith('modalidade-'))) {
    const liberadas = Object.keys(estados).filter(k => /^modalidade-\d+$/.test(k) && estados[k] === 'liberado').map(k => k.slice(11))
    const pedidas = Array.isArray(filtros.modalidades) && filtros.modalidades.length ? filtros.modalidades.map(String) : liberadas
    const efetivas = pedidas.filter(m => liberadas.includes(m))
    filtros.modalidades = efetivas.length ? efetivas : ['-1']
  }
  return { criterioPrazo: 'janela_encerramento' }
}

export function criarHandler({ fetcher = fetch, env = process.env, validarSessao = usuarioLogado, rodarColeta = coletarRodada, rodarMercados = coletarMercados, rodarAtas = coletarAtas, sessaoCompleta = (b, a, t) => dadosDaSessao(b, a, t, fetcher) } = {}) {
  const cachePerfilHoje = criarCachePerfilHoje()
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    const acao = String(req.query?.acao ?? '')
    if (!acao.startsWith('turso-')) return res.status(410).json({ error: 'A pesquisa foi atualizada. Recarregue a página para usar o catálogo indexado.' })
    const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL
    const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
    if (!base || !anon) return res.status(503).json({ error: 'Configuração Supabase ausente no servidor' })
    const turso = clienteTurso(env, fetcher)
    try {
      if (acao === 'turso-coletar') {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' })
        // O token mora no banco (licitaflow_turso.config): a Vercel só pergunta se o cabeçalho confere.
        const coleta = String(req.headers['x-coleta'] ?? '')
        if (!/^[0-9a-f]{32,200}$/.test(coleta) || !env.SUPABASE_SERVICE_ROLE_KEY) return res.status(401).json({ error: 'Não autorizado' })
        const ok = await rpcServico(fetcher, base, env.SUPABASE_SERVICE_ROLE_KEY, 'turso_conferir_token', { p_token: coleta })
        if (ok !== true) return res.status(401).json({ error: 'Não autorizado' })
        if (!turso) return res.status(503).json({ error: 'Turso não configurado' })
        const sv=async(path,op={})=>{const r=await fetcher(base+path,{...op,headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json',...op.headers},signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error('Falha na coleta de mercados');return r.status===204?null:r.json()}
        const chaveServico = env.SUPABASE_SERVICE_ROLE_KEY
        const trabalho = await rpcServico(fetcher, base, chaveServico, 'turso_coleta_adquirir', {})
        if (trabalho?.ocupado === true) return res.status(200).json({ ocupado: true })
        if (!/^[0-9a-f-]{36}$/i.test(trabalho?.lease ?? '')) return res.status(503).json({ error: 'Não foi possível reservar a rodada de editais.' })
        // Só confia no marcador privado depois de autenticar o token do agendador.
        const soEditais = req.headers['x-coleta-escopo'] === 'editais'
        let fim = { p_estado: 'na_fila', p_motivo: 'rodada', p_gravados: 0 }
        let resposta = { semPedido: true }
        let confirmado = false
        try {
          if (!soEditais || trabalho.pedido) {
            // Espera as duas atividades existentes antes de liberar a próxima rodada, mesmo se uma falhar.
            const [mercado, editais, atas] = await Promise.allSettled([soEditais ? Promise.resolve({ ignorado: true }) : rodarMercados(sv, { turso }), rodarColeta(turso, { fetcher: fetcher === fetch ? fetchPncp : fetcher, somenteIncremental: soEditais, ...(env.TURSO_PUBLICACOES_REGIONAIS_UFS ? { ufsRegionais:env.TURSO_PUBLICACOES_REGIONAIS_UFS } : {}) }), soEditais ? Promise.resolve({ ignorado: true }) : rodarAtas(turso, { fetcher: fetcher === fetch ? fetchPncp : fetcher })])
            if (editais.status === 'rejected') throw editais.reason
            fim = resultadoDaColetaManual(editais.value)
            resposta = { mercados: mercado.status === 'fulfilled' ? mercado.value : { erro: true }, feitos: editais.value, atas: atas.status === 'fulfilled' ? atas.value : { erro: true } }
          }
        } catch (e) {
          if (e instanceof BloqueioTurso || e instanceof CotaTurso) fim.p_motivo = 'cota'
          else fim.p_motivo = 'fonte'
          throw e
        } finally {
          // Responder antes desta RPC fecha a função serverless e cancela a confirmação/soltura do lease.
          confirmado = await rpcServico(fetcher, base, chaveServico, 'turso_coleta_concluir', { p_lease: trabalho.lease, ...fim }).catch(() => null) === true
          if (!confirmado) console.warn('[turso-coletar] confirmação da rodada não retornou sucesso')
        }
        if (trabalho.pedido && !confirmado) return res.status(503).json({ error: 'Não foi possível confirmar o resultado da atualização.' })
        return res.status(200).json(resposta)
      }
      const token = req.headers.authorization
      if (!/^Bearer \S+$/.test(token ?? '')) return res.status(401).json({ error: 'Entre na sua conta' })
      // A sessão confirmada fica 5 minutos em memória: a busca não espera o Supabase a cada página.
      // Inicia apenas quando a rota aguarda a sessão: respostas antecipadas não podem
      // deixar uma rejeição de timeout sem consumidor durante uma falha do Supabase.
      const sessao = () => emCache('sessao', token, 5 * 60_000, () => validarSessao(base, anon, token), 2000)

      // Indicadores exclusivos do painel. O cache agregado no servidor evita recontagens;
      // a resposta HTTP continua no-store e só é entregue depois de validar a sessão.
      const detalhesHoje = acao === 'turso-itens-publicados-hoje'
      const soPerfilHoje = acao === 'turso-resumo-perfil-hoje'
      if (acao === 'turso-resumo-hoje' || detalhesHoje || soPerfilHoje) {
        if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' })
        const vence = Date.now()+13_000
        const usuario = await sessao()
        if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
        if (!turso) return res.status(503).json({ error: 'Base de editais indisponível.' })
        const agora = new Date()
        const dia = agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
        if (soPerfilHoje && (typeof req.query?.org !== 'string' || !req.query.org)) return res.status(403).json({error:'Organização necessária para ver o perfil.'})
        if (soPerfilHoje && req.query?.data !== dia) return res.status(409).json({error:'O dia mudou. Atualize o painel.'})
        if (soPerfilHoje && (typeof req.query?.termos !== 'string' || !req.query.termos.trim())) return res.status(400).json({error:'Palavras-chave necessárias para ver o perfil.'})
        if (detalhesHoje && typeof req.query?.org !== 'string') return res.status(403).json({error:'Organização necessária para ver os itens.'})
        let estados
        if (req.query?.org != null) {
          try {
            estados = await comPrazoResumo(
              () => portaisDaOrganizacao({base,anon,token,org:req.query.org,fetcher}),
              Math.max(1,Math.min(3500,vence-Date.now()-1000)),
            )
          } catch(e) {
            console.warn('[turso-resumo-hoje]', { etapas:[{etapa:'escopo',motivo:e?.status===403?'acesso':motivoResumo(e)}] })
            return res.status(e?.status===403 || e?.status===400?403:503).json({error:'Não foi possível confirmar o acesso ao resumo.'})
          }
        }
        // O recorte legado (sem org) só consulta agregados públicos e não carrega cache de outra organização.
        const recorte = recorteResumoAutorizado(req.query, estados)
        const { mods, portais, excluirOrgaoCaixa } = recorte
        if (detalhesHoje) {
          if (Object.keys(estados).some(k=>k.startsWith('filtro-')) && estados['filtro-publicacao']!=='liberado') {
            return res.status(403).json({error:'A consulta por data de publicação não está liberada.'})
          }
          if (req.query?.data !== dia) return res.status(409).json({error:'O dia mudou. Atualize o painel.'})
          if (excedeuLimite('turso-itens-publicados-hoje', usuario, 30)) {
            res.setHeader('Retry-After','60')
            return res.status(429).json({error:'Muitas consultas. Aguarde um minuto.'})
          }
          const contexto = JSON.stringify([usuario,req.query.org])
          const dados = await comPrazoResumo(() => listarItensPublicadosHoje(turso, {
            agora,mods,portais,excluirOrgaoCaixa,contexto,cursor:req.query?.cursor,
          }), Math.max(1,Math.min(4000,vence-Date.now())))
          return res.status(200).json(dados)
        }
        const disponivel = Math.max(1, vence - Date.now())
        const opcoes = {portais, excluirOrgaoCaixa}
        // O painel novo pede o perfil sozinho; consumidores antigos com termos mantêm a resposta combinada.
        const principal = soPerfilHoje ? null : cacheResumoHoje(env.TURSO_DATABASE_URL, dia, recorte, () => resumoHojeParcial(turso, agora, mods, {
          ...opcoes,msPrincipal:Math.min(disponivel,3300),msComplementos:Math.min(disponivel,2300),
        }))
        const termos = String(req.query?.termos ?? '').trim().slice(0, 300)
        const limitado = !!termos && excedeuLimite('turso-resumo-perfil', usuario, 20)
        if (soPerfilHoje && limitado) {
          res.setHeader('Retry-After','60')
          return res.status(429).json({error:'Muitas consultas. Aguarde um minuto.'})
        }
        const perfil = !termos || limitado ? Promise.resolve(null) : cachePerfilHoje({
          base:env.TURSO_DATABASE_URL, usuario, org:req.query?.org??null, dia, recorte, termos,
        }, async () => {
          try {
            const ler = (ms, signal) => perfilHoje(turso, termos, agora, mods, { ...opcoes, ms, signal })
            const medidas = soPerfilHoje
              ? await consultarPerfilComPrazo(Math.min(disponivel,6500), ler)
              : await consultarPerfilNaEspera(principal, disponivel, ler)
            return { ...medidas, consultadoEm:new Date().toISOString() }
          } catch(e) {
            const motivo = ['consulta','formato','cota'].includes(e?.motivo) ? e.motivo : motivoResumo(e)
            console.warn('[turso-resumo-hoje]', { etapas:[{ etapa:'perfil', motivo }], indisponiveis:1, independente:soPerfilHoje })
            return null
          }
        })
        if (soPerfilHoje) {
          const dados = await perfil
          if (!dados) return res.status(503).json({error:'Perfil temporariamente indisponível.'})
          if (new Date().toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'}) !== dia)
            return res.status(409).json({error:'O dia mudou. Atualize o painel.'})
          return res.status(200).json({data:dia,perfil:dados})
        }
        const [dados, recortePerfil] = await Promise.all([principal, perfil])
        return res.status(200).json(recortePerfil ? { ...dados, perfil:recortePerfil } : termos ? {
          ...dados, perfilIndisponivel:true, indisponiveis:[...(dados.indisponiveis??[]),'perfil'],
        } : dados)
      }

      const ehMaster = async () => {
        const r = await fetcher(`${base}/rest/v1/rpc/is_platform_admin`, { method: 'POST', headers: { apikey: anon, Authorization: token, 'Content-Type': 'application/json' }, body: '{}' })
        return (await r.json().catch(() => false)) === true
      }

      if (acao === 'turso-reparo') {
        if (req.method !== 'POST') return res.status(405).json({ error:'Método não permitido' })
        const usuario = await sessao()
        if (!usuario || !await ehMaster()) return res.status(403).json({ error:'Acesso restrito ao master' })
        if (!turso) return res.status(503).json({ error:'Catálogo indisponível' })
        if (excedeuLimite('turso-reparo', usuario, 10)) return res.status(429).json({ error:'Aguarde um minuto.' })
        const { operacao, periodo, modalidade, intervalo = 5 } = req.body ?? {}
        const [atual] = await turso.consultar("select valor from coleta_estado where chave='reparo'")
        const tarefa = atual && JSON.parse(atual.valor)
        let nova
        if (operacao === 'iniciar' && (!tarefa || tarefa.estado === 'concluido')) {
          nova = novoReparo(periodo, modalidade, MODALIDADES_HISTORICO)
          if (!nova || ![1,5,15,30,60].includes(intervalo)) return res.status(400).json({ error:'Informe um mês ou ano do histórico e uma modalidade disponível.' })
          nova.intervalo = intervalo
        } else if (operacao === 'pausar' && tarefa?.estado === 'pendente') {
          nova = { ...tarefa, estado:'pausado' }
        } else if (operacao === 'retomar' && ['pausado','falha'].includes(tarefa?.estado)) {
          nova = { ...tarefa, estado:'pendente', falhas:0, tentarEm:null }
        } else return res.status(409).json({ error:'Confira a tarefa em andamento.' })
        const [ok] = await turso.consultar(`insert into coleta_estado(chave,valor,atualizado_em) values('reparo',?,datetime('now'))
          on conflict(chave) do update set valor=excluded.valor,atualizado_em=excluded.atualizado_em where coleta_estado.valor=? returning chave`,
          [JSON.stringify(nova), atual?.valor ?? null])
        if (!ok) return res.status(409).json({ error:'O progresso mudou. Atualize e tente novamente.' })
        return res.status(200).json(nova)
      }

      if(acao==='turso-cobertura'){
        if(req.method!=='GET')return res.status(405).json({error:'Método não permitido'})
        if(!await sessao()||!await ehMaster())return res.status(403).json({error:'Acesso restrito ao master'})
        if(!turso)return res.status(503).json({error:'Catálogo indisponível'})
        return res.json(await emCache('turso-cobertura',env.TURSO_DATABASE_URL,5*60000,()=>coberturaTurso(turso),2))
      }
      if (acao === 'turso-mercado'||acao==='turso-mercado-admin') {
        if(req.method!=='POST')return res.status(405).json({error:'Método não permitido'})
        const usuario=await sessao();if(!usuario)return res.status(401).json({error:'Entre na sua conta'})
        if(!turso||!env.SUPABASE_SERVICE_ROLE_KEY)return res.status(503).json({error:'Catálogo indisponível'})
        const b=typeof req.body==='string'?JSON.parse(req.body||'{}'):req.body??{}
        const admin=acao==='turso-mercado-admin';if(admin&&!await ehMaster())return res.status(403).json({error:'Acesso restrito ao master'})
        if(!/^[a-z0-9-]{2,40}$/.test(b.modulo??'')||!admin&&!/^[-a-f0-9]{36}$/.test(b.org??''))return res.status(400).json({error:'Módulo ou organização inválida'})
        const cr=await fetcher(base+'/rest/v1/rpc/'+(admin?'admin_contexto_mercado':'mercado_contexto'),{method:'POST',headers:{apikey:anon,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify(admin?{p_modulo:b.modulo}:{p_org:b.org,p_modulo:b.modulo}),signal:AbortSignal.timeout(10000)})
        if(!cr.ok)return res.status(403).json({error:'Módulo não contratado ou acesso encerrado'})
        const contexto=await cr.json();if(!contexto)return res.status(404).json({error:'Mercado não encontrado'});const pagina=Math.min(10000,Math.max(1,Math.floor(Number(b.pagina))||1))
        const busca=String(b.busca??'').trim().slice(0,80),uf=/^[A-Z]{2}$/.test(b.uf??'')?b.uf:''
        if(!excedeuLimite('mercados',usuario,60)) {
          // Mercados avulsos consultam exclusivamente anúncios, inclusive em clientes antigos
          // que ainda enviam origem=editais. Nunca redirecionar para a base de licitações.
          return res.json(await buscarAnuncios(turso,{modulo:b.modulo,busca,uf,pagina,cidade:String(b.cidade??'').trim().slice(0,60),tipo:String(b.tipo??'').slice(0,40),fonte:String(b.fonte??'').slice(0,80),venda:String(b.venda??''),precoMin:b.precoMin,precoMax:b.precoMax,descontoMin:b.descontoMin,financiamento:b.financiamento===true,ordem:String(b.ordem??'recentes'),facetas:b.facetas===true}))
        }
        return res.status(429).json({error:'Aguarde um minuto antes de consultar novamente'})
      }

      // Lista oficial da CAIXA importada pelo master, um estado por chamada (a CAIXA recusa servidores de nuvem).
      if (acao === 'turso-mercado-importar') {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' })
        if (!(await sessao()) || !(await ehMaster())) return res.status(403).json({ error: 'Acesso restrito ao master' })
        if (!turso || !env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({ error: 'Catálogo indisponível' })
        const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
        if (!/^[A-Z]{2}$/.test(b.uf ?? '')) return res.status(400).json({ error: 'Estado inválido' })
        const sv = async (path, op = {}) => { const r = await fetcher(base + path, { ...op, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', ...op.headers }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('Falha ao registrar a importação'); return r.status === 204 ? null : r.json() }
        // O painel manda o texto do estado compactado (gzip + base64) para ficar longe do limite de 4,5 MB da Vercel.
        let texto
        try { texto = typeof b.gz === 'string' ? gunzipSync(Buffer.from(b.gz, 'base64'), { maxOutputLength: 8_000_000 }).toString('utf8') : b.texto } catch { return res.status(400).json({ error: 'Arquivo compactado inválido' }) }
        try { return res.status(200).json(await importarCaixa(turso, sv, { uf: b.uf, texto })) }
        catch (e) { if (e.status === 400) return res.status(400).json({ error: e.message }); throw e }
      }

      if (acao === 'turso-logs-registrar') {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' })
        if (!turso) return res.status(202).json({ gravados: 0 })
        // Cota de escrita do mês apertada: os logs (opcionais) param primeiro.
        const nivel = nivelConhecido(turso)
        if (nivel && peloMenos(nivel.escritas, 'economia')) return res.status(202).json({ gravados: 0, cota: nivel.escritas })
        const quem = await emCache('sessao-email', token, 5 * 60_000, () => sessaoCompleta(base, anon, token), 2000)
        if (!quem) return res.status(401).json({ error: 'Entre na sua conta' })
        if (excedeuLimite('turso-logs', quem.id, 30)) return res.status(429).json({ error: 'Muitos registros em pouco tempo.' })
        const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
        const gravados = await registrarLogs(turso, { usuario: quem.id, email: quem.email, org: corpo.org, navegador: req.headers['user-agent'] }, corpo.eventos)
        return res.status(200).json({ gravados })
      }
      if (acao === 'turso-logs') {
        if (!(await sessao())) return res.status(401).json({ error: 'Entre na sua conta' })
        if (!(await ehMaster())) return res.status(403).json({ error: 'Acesso restrito ao master' })
        if (!turso) return res.status(200).json({ configurado: false })
        return res.status(200).json({ configurado: true, ...(await consultarLogs(turso, req.query ?? {})) })
      }
      if (acao === 'turso-situacao') {
        if (!(await sessao())) return res.status(401).json({ error: 'Entre na sua conta' })
        if (!(await ehMaster())) return res.status(403).json({ error: 'Acesso restrito ao master' })
        const coletaAgendada = env.SUPABASE_SERVICE_ROLE_KEY ? (await rpcServico(fetcher, base, env.SUPABASE_SERVICE_ROLE_KEY, 'turso_coleta_ativa', {}).catch(() => false)) === true : false
        if (!turso) return res.status(200).json({ configurado: false, coletaAgendada })
        try {
          // Só lê o que a coleta já contou; ?recontar=1 conta agora (lê a base inteira: use com moderação).
          return res.status(200).json({ configurado: true, coletaAgendada, ...(await situacaoTurso(turso, { recontar: req.query?.recontar === '1' })) })
        } catch (e) {
          if (e instanceof BloqueioTurso) return res.status(200).json({ configurado: true, coletaAgendada, bloqueado: true, bloqueadoAte: e.ate, erro: e.message })
          throw e
        }
      }
      if (acao === 'turso-buscar') {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' })
        if (!turso) return res.status(409).json({ error: 'A base rápida ainda não foi conectada.', codigo: 'turso_indisponivel' })
        const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
        const usuario = await sessao()
        if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
        const estadosPortais = await portaisDaOrganizacao({base, anon, token, org:corpo.org, fetcher})
        const filtros = filtrarPortaisDaBusca(corpo.filtros && typeof corpo.filtros === 'object' ? corpo.filtros : {}, estadosPortais)
        const janela = prepararJanelaEncerramento(filtros, estadosPortais)
        if (!filtros.portais.length) return res.status(200).json({data:[],totalRegistros:0,totalPaginas:0,orgaos:[],catalogo:{carga_inicial_concluida:true},detalhesPendentes:0,...janela})
        const pagina = Number(corpo.pagina) || 1
        // A chave incorpora o filtro efetivo, depois de confirmar a liberação.
        const chave = JSON.stringify([filtros, pagina])
        const consulta = emCache('turso-busca', chave, 60_000, () => buscarTurso(turso, filtros, pagina), 500)
        consulta.catch(() => undefined)
        if (excedeuLimite('turso-buscar', usuario, 90)) return res.status(429).json({ error: 'Muitas consultas em pouco tempo. Aguarde um minuto.' })
        const r = await consulta
        // A carga incompleta já pode responder; informa a cobertura em vez de descartar resultados.
        const avisos = []
        if (!r.catalogo.carga_inicial_concluida) avisos.push('A carga inicial está em andamento; os resultados ainda são parciais.')
        // Encerrados (data passada ou busca por publicação) só existem no Turso: o Postgres não teria como responder.
        // Os itens dos encerrados não são guardados, então a cobertura de itens não vale aqui.
        if (r.historico) { const { coberturaItens, comTermo, ...resposta } = r; return res.status(200).json({ ...resposta, ...janela, catalogo: { ...resposta.catalogo, aviso: avisos.join(' ') || null } }) }
        if (r.detalhesPendentes > Math.max(20, r.totalRegistros * 0.1)) avisos.push('Há itens em coleta; os filtros por item podem retornar resultados parciais.')
        // Palavra-chave também procura nos itens: comunica quando essa parte da cobertura ainda é parcial.
        if (r.comTermo && r.coberturaItens < 0.9) avisos.push('A busca já consulta os objetos dos editais; a pesquisa nos itens será ampliada conforme a coleta avança.')
        const { coberturaItens, comTermo, ...resposta } = r
        return res.status(200).json({ ...resposta, catalogo: { ...resposta.catalogo, aviso: avisos.join(' ') || null, cobertura_itens: Math.round(coberturaItens * 100) } })
      }
      // Processos do Portal de Compras Públicas ainda sem nenhuma proposta ("iminência de deserto"), lidos pela coleta.
      if (acao === 'turso-pcp-iminencia') {
        if (!(await sessao())) return res.status(401).json({ error: 'Entre na sua conta' })
        if (!turso) return res.status(409).json({ error: 'A base rápida ainda não foi conectada.', codigo: 'turso_indisponivel' })
        return res.status(200).json(await emCache('turso-pcp-iminencia', 'lista', 2 * 60_000, () => iminenciaPCPTurso(turso), 5))
      }
      if (acao === 'turso-orgaos') {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' })
        if (!turso) return res.status(409).json({ error: 'A base rápida ainda não foi conectada.', codigo: 'turso_indisponivel' })
        const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
        const usuario = await sessao()
        if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
        const estadosPortais = await portaisDaOrganizacao({base, anon, token, org:corpo.org, fetcher})
        const filtros = filtrarPortaisDaBusca(corpo.filtros && typeof corpo.filtros === 'object' ? corpo.filtros : {}, estadosPortais)
        const janela = prepararJanelaEncerramento(filtros, estadosPortais)
        if (!filtros.portais.length) return res.status(200).json({orgaos: [], ...janela})
        const consulta = emCache('turso-orgaos', JSON.stringify(filtros), 5 * 60_000, () => orgaosTurso(turso, filtros), 300)
        consulta.catch(() => undefined)
        if (excedeuLimite('turso-orgaos', usuario, 20)) return res.status(429).json({ error: 'Muitas consultas em pouco tempo. Aguarde um minuto.' })
        return res.status(200).json({ orgaos: await consulta, ...janela })
      }
      if (acao === 'turso-atas-registro') {
        if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' })
        if (!turso) return res.status(503).json({ error: 'A base de atas ainda não foi conectada.' })
        const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
        const usuario = await sessao()
        if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
        const estados = await portaisDaOrganizacao({ base, anon, token, org: corpo.org, fetcher })
        if (estados['recurso-atas-registro-preco'] !== 'liberado') return res.status(403).json({ error: 'As atas de registro de preço não estão liberadas para esta conta.' })
        if (excedeuLimite('turso-atas-registro', usuario, 60)) return res.status(429).json({ error: 'Muitas consultas em pouco tempo. Aguarde um minuto.' })
        const filtros = corpo.filtros && typeof corpo.filtros === 'object' ? corpo.filtros : {}, pagina = Number(corpo.pagina) || 1
        return res.status(200).json(await emCache('turso-atas-registro', JSON.stringify([filtros, pagina]), 60_000, () => buscarAtas(turso, filtros, pagina), 300))
      }
      if (acao === 'turso-itens') {
        const controle = String(req.query?.controle ?? '')
        if (!/^\d{14}-\d-\d+\/\d{4}$/.test(controle)) return res.status(400).json({ error: 'Edital inválido' })
        if (!turso) return res.status(409).json({ error: 'A base rápida ainda não foi conectada.' })
        if (nivelConhecido(turso)?.leituras === 'parado') return res.status(409).json({ error: 'A base rápida está economizando a cota do mês.', codigo: 'turso_cota' })
        const itens = itensTurso(turso, controle)
        itens.catch(() => undefined)
        if (!(await sessao())) return res.status(401).json({ error: 'Entre na sua conta' })
        const lista = await itens
        if (!lista) return res.status(404).json({ error: 'Itens ainda não coletados.' })
        res.setHeader('Cache-Control', 'private, max-age=300'); res.setHeader('Vary', 'Authorization')
        return res.status(200).json({ itens: lista })
      }
      return res.status(400).json({ error: 'Ação inválida' })
    } catch (e) {
      if (acao === 'turso-resumo-hoje' || acao === 'turso-resumo-perfil-hoje') {
        console.warn('[turso-resumo-hoje]', { etapas:[{ etapa:'rota', motivo:motivoResumo(e) }] })
        return res.status(503).json({ error:'Resumo de editais temporariamente indisponível.' })
      }
      if (e instanceof FiltroInvalido) return res.status(400).json({ error: e.message })
      if (acao === 'turso-itens-publicados-hoje') {
        console.warn('[turso-itens-publicados-hoje]', {motivo:motivoResumo(e)})
        return res.status(503).json({error:'Itens publicados temporariamente indisponíveis.'})
      }
      // Banco bloqueado pelo Turso (cota estourada): cada endereço responde de um jeito que o app já sabe tratar.
      if (e instanceof BloqueioTurso) {
        if (acao === 'turso-coletar') return res.status(200).json({ bloqueado: true, ate: e.ate })
        if (acao === 'turso-logs-registrar') return res.status(202).json({ gravados: 0, bloqueado: true })
        return res.status(409).json({ error: 'A base rápida está bloqueada pelo Turso (cota do mês).', codigo: 'turso_cota', bloqueadoAte: e.ate })
      }
      // O app volta para o Postgres em qualquer 409 que não seja de itens (src/lib/buscaIndice.ts).
      if (e instanceof CotaTurso) return res.status(409).json({ error: 'A base rápida está economizando a cota do mês.', codigo: 'turso_cota' })
      return res.status(e.status ?? 500).json({ error: e.status ? e.message : 'Não foi possível concluir agora.', ...(e.codigo ? {codigo:e.codigo} : {}) })
    }
  }
}

export default criarHandler()
