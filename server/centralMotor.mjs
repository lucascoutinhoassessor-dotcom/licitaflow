import {setTimeout as aguardar} from 'node:timers/promises'
import { ambientePca, carregarIndicePca, lerConsultaPca } from './mercado-pca.js'
import { buscarIndicePca } from './mercado-pca-produto.js'
import { chaveDosAgentes } from './iaPlataforma.js'
import { conversarIA } from './iaCliente.js'
import {credencialGratuitaValida, criarPlanejamentoGratuito, planoPrecoDireto} from './centralCotaGratuita.mjs'
import { buscarCompras, filtrarLinhas, lerFiltrosPreco, linhaDeCompra, precoValido, precosPorUnidade } from './precos.js'
import { pesquisarCentralCatalogo } from './centralCatalogo.mjs'
import { comNovaTentativa, termoDasPalavras } from './centralFiltrosCatalogo.mjs'
import { CotaTurso, FiltroInvalido } from './turso.js'
import { comHostAlternativoPncp } from './pncpHost.js'
import { executarOrquestrador, planejarComSdk, projetarMemoriaDuravel } from './centralOrquestrador.mjs'

const ferramentasConhecidas=['oportunidades','edital','precos','pca']


// Serviço de aplicação: recebe o envelope já verificado pelo callback existente.
import { FALAS, interpretarConversa } from './centralConversa.mjs'
import { SEGMENTO } from './centralIntencoes.mjs'
import { ASSUNTOS_WHATSAPP, formatarDadosEmpresa } from './centralDadosEmpresa.mjs'
import { FERRAMENTAS_WHATSAPP, abrirConversa, contemSegredo, conversarComAgente, lembrar, motivoDaFalha, responderSemIA, resumirAchados } from './centralAgente.mjs'

export function criarMotorCentral({ bancoAgentes, segredoAgentes, pesquisarCatalogo = pesquisarCentralCatalogo,
  fetcher = fetch, agora = Date.now, versao, registrarModelo, umaTentativaModelo = false, perfilCotaGratuita, pilotoOportunidades=false, envPca = ambientePca() } = {}) {
  if(typeof bancoAgentes!=='function'||!segredoAgentes)throw new TypeError('Configuração do motor ausente')

  return async ({entrada,canal,chamar,signal})=>{
    const {ator,evento,grupo,instancia,pergunta,citada}=entrada
    const posicaoLink=String(pergunta??'').trim().match(/^repita o link oficial da (primeira|segunda|terceira) op[cç][aã]o[.!?]?$/iu)?.[1]?.toLowerCase()
    const turno=await chamar('central_abrir_turno',{p_evento:evento,p_ator:ator,p_grupo:grupo,p_instancia:instancia})
    if(!turno||!Array.isArray(turno.ferramentas))return null
    const ferramentas=ferramentasConhecidas.filter(k=>turno.ferramentas.includes(k))
    if(!ferramentas.length)return null
    const escopo={org:turno.org,empresa:turno.empresa,autor:ator,conversa:canal}
    const p_interacao=turno.interacao
    let usadas=[]
    const consultaOk=async f=>await chamar('central_revalidar_leitura',{p_interacao,p_ferramenta:f,p_operacao:'leitura'})===true
    const selar=async (lista,operacao='leitura')=>{
      const ok=await chamar('central_selar_leituras',{p_interacao,p_ferramentas:lista,p_operacao:operacao})===true
      if(ok)usadas=lista
      return ok
    }
    const marco=(p_fase,p_externo=null)=>chamar('central_marco_interacao',{p_interacao,p_fase,p_externo})
    if(await marco('processada')!==true)return null
    if(/^[0-9][A-Za-z0-9._-]{0,30}$/.test(versao??'')){
      await chamar('central_registrar_sinal',{p_grupo:grupo,p_instancia:instancia,p_sinal:'versao_assistente',
       p_estado:'ok',p_motivo:null,p_versao:versao,p_observado:new Date(agora()).toISOString()}).catch(()=>{})
    }
    // O plano é descartável. Persistem somente filtros e referências públicas validadas.
    const lerMemoria=(p_acao,p_dados=null)=>chamar('central_memoria',{p_interacao,p_acao,p_dados})
    const estado=await lerMemoria('ler')
    const anterior=estado?{...estado,escopo}:null
    // Atalho apenas para repetir uma referência pública já obtida nesta conversa.
    // Não faz busca nova, não interpreta pedidos compostos e passa pelo mesmo orquestrador e permissões.
    const planoReferencia=posicaoLink&&ferramentas.includes('edital')?{modo:'continuar',
      passos:[{tool:'edital',args:{posicao:{primeira:1,segunda:2,terceira:3}[posicaoLink]}}]}:null
    if(posicaoLink&&!planoReferencia)return null
    const comPrazo=(url,op={})=>fetcher(url,{...op,signal:op.signal?AbortSignal.any([signal,op.signal]):signal})
    // Só a empresa do turno, já conferida pelo banco. Falha de leitura não vira "sem palavras-chave".
    let palavras=null
    const lerEmpresa=async()=>{
      const [e]=await (await bancoAgentes('empresas?id=eq.'+escopo.empresa+'&org_id=eq.'+escopo.org+'&ativa=is.true&select=razao_social,municipio,uf,palavras_chave&limit=1')).json()
      if(!Array.isArray(e?.palavras_chave))throw Error('empresa_indisponivel')
      return {nome:e.razao_social,municipio:e.municipio,uf:e.uf,palavras:[...new Set(e.palavras_chave.map(x=>String(x??'').replace(/[;,]/g,' ').replace(/\s+/g,' ').trim()).filter(x=>x.length>1))].slice(0,10)}
    }
    const lerPalavras=async()=>(await lerEmpresa()).palavras
    let consultado=false, mostradas=[]
    const servicos={oportunidades:async({args})=>{
      let f=args
      if(args.termo===SEGMENTO){
        palavras=await lerPalavras()
        if(!palavras.length)return {indisponivel:true}
        f={...args,termo:termoDasPalavras(palavras)}
      }
      const dado=await comNovaTentativa(()=>pesquisarCatalogo({a:{org_id:escopo.org,grupo},interacao:p_interacao,chamar,fetcher:comPrazo,f,agora:new Date(agora())}),
        {sinal:signal,repetir:e=>!(e instanceof FiltroInvalido||e instanceof CotaTurso||e?.bloqueado)})
      if(!dado||dado.refinar||dado.indisponivel)return {indisponivel:true}
      if(Array.isArray(dado.lista))mostradas=dado.lista
      consultado ||= Array.isArray(dado.lista)&&Number.isSafeInteger(dado.total)
      return {...dado,escopo}
    },precos:async({args})=>{
      if(!args.tipo||!args.codigo)return {escopo,precisaCodigo:true}
      const hoje=new Date(agora()).toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'})
      const ate=args.ate??hoje
      const antes=new Date(ate+'T12:00:00Z')
      antes.setUTCDate(antes.getUTCDate()-180)
      const de=args.de??antes.toISOString().slice(0,10)
      if(de>ate||ate>hoje||Date.parse(ate)-Date.parse(de)>366*86400_000)return {indisponivel:true}
      const {todas,incompleto}=await buscarCompras(args.tipo==='catser'?'S':'M',Number(args.codigo),
        {uf:args.uf,de,ate,exato:args.tipo==='catmat'},{fetcher:comPrazo,signal})
      const linhas=todas.map(linhaDeCompra).filter(precoValido)
      const filtradas=filtrarLinhas(linhas,lerFiltrosPreco({mun:args.municipio,mod:args.modalidade}))
      const lista=precosPorUnidade(filtradas.map(l=>l.capacidade?{...l,unidade:l.unidade+' '+l.capacidade+' '+(l.medida||'')}:l))
      const frequencia=new Map()
      if(args.analise)for(const l of filtradas){
        if(args.analise==='fornecedor'&&!/^\d{14}$/.test(l.cnpj||''))continue
        const nome=String(l[args.analise]||'').trim().toUpperCase()
        if(nome&&!/https?:|www\.|@|[\r\n]/i.test(nome))frequencia.set(nome,(frequencia.get(nome)||0)+1)
      }
      const ranking=[...frequencia].sort((a,b)=>b[1]-a[1]).slice(0,3)
      consultado=true
      return {escopo,lista,ranking,de,ate,parcial:incompleto}
    },pca:async({args})=>{
      if(!args.termo)return {escopo,precisaTermo:true}
      const hoje=new Date(agora()).toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'})
      const filtro=lerConsultaPca({...args,modo:'produto',org:escopo.org,ano:String(args.ano??(Number(hoje.slice(0,4))+1))})
      const indice=await carregarIndicePca(filtro,hoje,envPca,comPrazo)
      const r=buscarIndicePca(indice,filtro,hoje)
      if(r.estado==='indisponivel')return {indisponivel:true}
      consultado=true
      return {escopo,lista:r.orgaos,ano:r.ano,dataColeta:r.dataColeta}
    }}
    // Conversa individual: a IA ativa dos agentes conduz, com ferramentas e memória. As regras abaixo respondem
    // sozinhas quando não há IA, quando o limite dela acabou ou quando ela falha.
    // O Master vê por que a IA não respondeu; só a etapa, nunca o conteúdo.
    const sinalIA=p_etapa=>bancoAgentes('rpc/central_whatsapp_evento',{metodo:'POST',corpo:{p_grupo:grupo,p_etapa}}).catch(()=>null)
    let memoria=null, agente=null, reservou=false, iaFalhou=false, iaNoLimite=false
    if(pilotoOportunidades&&!planoReferencia){
      memoria=await abrirConversa({chamar,interacao:p_interacao,chaveLocal:JSON.stringify([escopo.org,escopo.empresa,canal,ator]),agora:agora()})
      const ia=contemSegredo(pergunta)?null:await chaveDosAgentes({banco:bancoAgentes,segredo:segredoAgentes,org:escopo.org}).catch(()=>null)
      reservou=!!ia&&await chamar('central_reservar_modelo',{p_interacao,p_provedor:ia.provedor,p_modelo:ia.modelo}).catch(()=>false)===true
      iaNoLimite=!!ia&&!reservou
      const acoes={dados:(p_assunto,p_filtro)=>chamar('central_whatsapp_dados',{p_interacao,p_assunto,p_filtro:p_filtro??null}).catch(()=>null),
        agir:(p_tipo,p_dados)=>chamar('central_whatsapp_acao',{p_interacao,p_tipo,p_dados})}
      if(iaNoLimite)await sinalIA('ia_limite_mensal')
      if(reservou&&await chamar('central_fisica',{p_interacao,p_num:1,p_fim:false,p_http:null,p_motivo:null,p_uso:{}}).catch(()=>false)===true){
        const publicas=['oportunidades','precos','pca'].filter(f=>ferramentas.includes(f))
        const consultar=f=>async args=>{
          if((!usadas.length&&!await selar(publicas))||!await consultaOk(f))return {nao_liberado:true}
          try{const {escopo:_,...dado}=await servicos[f]({args});return dado}catch(e){
            if(e instanceof FiltroInvalido)return {filtro_invalido:true}
            // O motivo fica no registro do servidor e a etapa aparece no Master; a pergunta nunca é gravada.
            console.warn('Consultora WhatsApp:',f,e?.name,e?.status??'',String(e?.message??'').slice(0,120))
            await sinalIA(e instanceof CotaTurso||e?.bloqueado?'busca_limite':'busca_falhou')
            return {indisponivel:true}
          }
        }
        const inicioIA=Date.now()
        const ctx={escopo,interacao:p_interacao,pergunta,agora:agora(),estado:memoria.estado,perfil:memoria.perfil,assuntos:new Set(),
          empresa:await lerEmpresa().catch(()=>({palavras:[]})),citada,dito:[pergunta,citada??'',...memoria.estado.msgs.filter(m=>m.p==='u').map(m=>m.t)].join(' '),
          pesquisar:consultar('oportunidades'),precos:consultar('precos'),pca:consultar('pca'),banco:bancoAgentes,
          edital:async controle=>{
            const {prepararDocumentos}=await import('./agentes.js')
            const buscar=comHostAlternativoPncp(fetcher), prazo=AbortSignal.any([signal,AbortSignal.timeout(30_000)])
            return prepararDocumentos(controle,(url,op={})=>buscar(url,{...op,signal:op.signal?AbortSignal.any([prazo,op.signal]):prazo}),{abrirZip:true})
          },
          lerImagem:async({sistema,pedido,anexos})=>{
            // Sobra tempo para a IA escrever a resposta depois da leitura.
            const resta=Math.min(35_000,inicioIA+68_000-Date.now())
            if(resta<4000)return null
            const {conversarIA,ordenarParaTeste}=await import('./iaCliente.js')
            const prazo=AbortSignal.any([signal,AbortSignal.timeout(resta)])
            const modelo=ia.provedor==='google'?ordenarParaTeste('google',[...new Set([ia.modelo,...(ia.modelosPermitidos??[])])])[0]:ia.modelo
            const r=await conversarIA({...ia,modelo,sistema,mensagens:[{papel:'usuario',texto:pedido}],anexos,maxTokens:3000,pausa:500,respostaRapida:true,
              fetcher:(url,op={})=>fetcher(url,{...op,signal:op.signal?AbortSignal.any([prazo,op.signal]):prazo})})
            ctx.usoImagem={entrada:(ctx.usoImagem?.entrada??0)+(r.entrada??0),saida:(ctx.usoImagem?.saida??0)+(r.saida??0)}
            return r.texto
          },
          dados:acoes.dados,
          agir:acoes.agir}
        let motivoIA='ia_sem_texto'
        const dita=await conversarComAgente({pergunta,ia,ctx,fetcher,signal,ferramentas:FERRAMENTAS_WHATSAPP.filter(f=>!f.usa||publicas.includes(f.usa))}).catch(e=>{motivoIA=motivoDaFalha(e);return null})
        await sinalIA(dita?'ia_respondeu':motivoIA)
        await chamar('central_fisica',{p_interacao,p_num:1,p_fim:true,p_http:dita?200:null,p_motivo:dita?null:'transporte',p_uso:dita?.uso??{}}).catch(()=>{})
        if(dita)await chamar('central_modelo_utilizado',{p_interacao,p_modelo:dita.modelo,p_entrada:dita.uso.entrada,p_saida:dita.uso.saida}).catch(()=>{})
        iaFalhou=!dita
        // Uma ação já executada é sempre informada, mesmo que a IA caia antes de escrever a resposta.
        const feito=ctx.executada?.feitos.length?'Pronto:\n'+ctx.executada.feitos.map(x=>'• '+x.nome+' ('+x.situacao+')').join('\n'):null
        if(dita||feito||usadas.length)agente={texto:dita?.texto??feito??resumirAchados(ctx.achados)??FALAS.instavel,assuntos:[...ctx.assuntos]}
      }
      // Sem a IA, a conversa continua na licitação em assunto: as regras por palavra leriam "prazo de entrega" como agenda.
      if((iaNoLimite||iaFalhou)&&!agente){
        const ctx={escopo,interacao:p_interacao,pergunta,agora:agora(),estado:memoria.estado,assuntos:new Set(),citada,...acoes}
        const texto=await responderSemIA(ctx,{limite:iaNoLimite}).catch(()=>null)
        if(texto)agente={texto,assuntos:[...ctx.assuntos]}
      }
    }
    // Sem a IA: frases comuns são resolvidas aqui. O que sobrar segue para o planejador
    // gratuito, se o Master o tiver habilitado; nunca fica sem resposta.
    const buscaAnterior=anterior?.filtros?.oportunidades
    const conversa=pilotoOportunidades&&!planoReferencia&&!agente?interpretarConversa(pergunta,{
      temBusca:!!buscaAnterior,aguardaTermo:buscaAnterior?.confirmacao_pendente===true}):null
    // Dados da empresa: o banco decide pela pessoa da pergunta e pela liberação do Master. Sem
    // liberação (ou sem a função instalada), segue o encaminhamento ao painel, como antes.
    let interno=conversa?.plano?.modo==='privado'&&ASSUNTOS_WHATSAPP.includes(conversa.plano.assunto)?conversa.plano:null
    const lerDados=()=>chamar('central_whatsapp_dados',{p_interacao,p_assunto:interno.assunto,p_filtro:interno.filtro??null}).catch(()=>null)
    const dado=interno?await lerDados():null
    let textoDados=formatarDadosEmpresa(dado)
    const falaLocal=conversa?.fala??textoDados??(['plataforma','empresas'].includes(interno?.assunto)
      ?dado?.estado==='nao_liberado'?FALAS.plataformaRestrita:FALAS.dadosIndisponiveis:null)
    const planoLocal=conversa?.plano??planoReferencia??(perfilCotaGratuita!==undefined&&ferramentas.includes('precos')?planoPrecoDireto(pergunta):null)
    let config, perfil=perfilCotaGratuita
    const fonteExclusiva=typeof perfilCotaGratuita==='function'?perfilCotaGratuita:null
    if(!planoLocal&&!falaLocal&&!agente&&!reservou)try {
      if(fonteExclusiva){
        const r=await fonteExclusiva(escopo)
        config=r?.config;perfil=r?.perfil
      }else config=await chaveDosAgentes({banco:bancoAgentes,segredo:segredoAgentes,org:escopo.org})
    } catch {}
    if(perfilCotaGratuita!==undefined&&!credencialGratuitaValida(config,perfil,agora()))config=null
    const reservar=async()=>await chamar('central_reservar_modelo',{p_interacao,p_provedor:config.provedor,p_modelo:config.modelo})===true
    const reservaRecusada=!!config&&!await reservar()
    if(reservaRecusada)config=null
    const tetoTentativas=umaTentativaModelo===true?1:2
    const planejamento=async pedido=>{
      const fim=Date.now()+50_000
      for(let num=1;num<=tetoTentativas;num++){
        signal.throwIfAborted()
        if(!config||Date.now()+500>=fim)return null
        let http=null, motivo=null, espera=0, uso={}, iniciada=false
        const fisica=p_fim=>chamar('central_fisica',{p_interacao,p_num:num,p_fim,p_http:http,p_motivo:motivo,p_uso:uso})
        const fetchModelo=async(url,op)=>{
          if(iniciada)throw new DOMException('Transporte já iniciado','AbortError')
          iniciada=true
          if(!await fisica(false))throw new Error('cota')
          if(num===1&&!await chamar('central_modelo_transporte',{p_interacao,p_fase:'iniciar',p_http:null}))throw Error('negado')
          const prazo=AbortSignal.timeout(Math.max(1,fim-Date.now()))
          const resp=await comPrazo(url,{...op,redirect:'error',signal:op.signal?AbortSignal.any([op.signal,prazo]):prazo})
          http=resp.status
          const retry=resp.headers?.get('retry-after')
          if(retry)espera=/^\d+$/.test(retry)?Number(retry)*1000:Math.max(0,Date.parse(retry)-Date.now())||0
          if(num===1)await chamar('central_modelo_transporte',{p_interacao,p_fase:'retorno',p_http:http}).catch(()=>{})
          return resp
        }
        const planejar=planejarComSdk(conversarIA,{...config,pausa:0,fetcher:fetchModelo},async m=>{
          uso=m
          if(typeof registrarModelo==='function')await registrarModelo({interacao:p_interacao,...m})
        })
        let plano
        try{
          plano=await planejar(pedido)
          if(!plano||typeof plano!=='object'||Array.isArray(plano))throw Error('planejamento_invalido')
        }catch(e){
          motivo=signal.aborted?'cancelada':[429,500,502,503,504].includes(http)?'temporaria':
           http===null?'transporte':e.message==='planejamento_incompleto'?'incompleta':
           http===200?'plano_invalido':'recusada'
        }
        if(!iniciada||!await fisica(true))throw Error('Não foi possível reconciliar a tentativa')
        if(!motivo||num===tetoTentativas){
          if(uso.modelo)await chamar('central_modelo_utilizado',{p_interacao,p_modelo:uso.modelo,p_entrada:uso.entrada??null,p_saida:uso.saida??null}).catch(()=>{})
          if(!motivo)return plano
        }
        const pausa=Math.max(espera,400*2**(num-1))
        if(num===tetoTentativas||motivo==='cancelada'||motivo==='recusada'||Date.now()+pausa+500>=fim)break
        await aguardar(pausa,undefined,{signal})
      }
      throw Error('Planejamento indisponível')
    }
    const planejamentoSeguro=config&&perfilCotaGratuita!==undefined?criarPlanejamentoGratuito({config,perfil,revalidarCredencial:fonteExclusiva?async()=>{const atual=await fonteExclusiva(escopo);return atual?.perfil?.impressao===perfil.impressao&&atual.perfil.projeto_ref===perfil.projeto_ref}:undefined,interacao:p_interacao,chamar,fetcher:comPrazo,signal,registrarModelo,agora}):planejamento
    let planejou=!!planoLocal
    const planejarModelo=async pedido=>{const p=await planejamentoSeguro(pedido);planejou=true;return p}
    let r=agente?{codigo:'conversa',texto:agente.texto}:falaLocal?{codigo:'conversa',texto:falaLocal}:(planoLocal||config)?await executarOrquestrador({pergunta,escopo,anterior,agora:agora(),
      planejar:planoLocal?async()=>planoLocal:planejarModelo, atualizar:async({tool})=>tool&&!await consultaOk(tool)?null:
       {escopo,ativo:true,participante:true,canal:true,plano:true,limiteRestante:3,ferramentas},
      contaConsulta:({ferramentas})=>selar(ferramentas),
      servicos}):{codigo:'indisponivel',texto:reservaRecusada?'Não consegui reservar o uso de IA para esta pergunta. Você pode consultar os dados no painel.':'Não consegui interpretar a pergunta agora. Tente novamente em instantes.'}
    if(pilotoOportunidades&&!consultado&&((r.codigo==='indisponivel'&&!planejou)||(r.codigo==='esclarecer'&&!planoLocal&&!r.memoria)))
      r={codigo:'conversa',texto:iaFalhou?FALAS.instavel:iaNoLimite?FALAS.limiteIA:FALAS.naoEntendi}
    // A IA também reconhece assuntos da conta: a resposta passa pela mesma liberação do Master.
    if(pilotoOportunidades&&!interno&&r.codigo==='encaminhada'){
      const assunto=r.assunto==='minhas_empresas'?'empresas':r.assunto==='funil'?'processos':r.assunto==='empresas'?null:r.assunto
      if(ASSUNTOS_WHATSAPP.includes(assunto)){
        interno={assunto,filtro:r.filtro}
        const lido=await lerDados()
        textoDados=formatarDadosEmpresa(lido)
        if(textoDados)r={codigo:'conversa',texto:textoDados}
        else if(assunto==='plataforma')r={codigo:'conversa',texto:lido?.estado==='nao_liberado'?FALAS.plataformaRestrita:FALAS.dadosIndisponiveis}
      }
    }
    if(palavras&&!palavras.length)r={codigo:'conversa',texto:FALAS.semSegmento}
    else if(palavras&&r.codigo==='respondida')r={...r,texto:r.texto+'\n\nBusquei pelas palavras-chave da empresa: '+palavras.slice(0,6).join(', ')+(palavras.length>6?' e mais '+(palavras.length-6):'')+'.'}
    if(!usadas.length&&!await selar([r.ferramentaEsclarecimento??ferramentas[0]],'resposta'))return null
    // Liberação desligada no meio do caminho impede a entrega.
    const validar=async()=> (await Promise.all([...usadas.map(consultaOk),
      ...(textoDados?[lerDados().then(d=>d?.estado==='consultado')]:[]),
      ...(agente?.assuntos??[]).map(a=>chamar('central_whatsapp_dados',{p_interacao,p_assunto:a,p_filtro:null}).then(d=>d?.estado==='consultado',()=>false))])).every(Boolean)
    if(r.codigo==='negado'||!await validar())return null
    if(r.codigo==='indisponivel'||r.codigo==='parcial')await marco('falha_processamento').catch(()=>false)
    const fase = consultado ? 'consulta_executada' : 'resposta_sem_consulta'
    if(await marco(fase)!==true)return null
    if((r.codigo==='respondida'||(r.codigo==='esclarecer'&&r.ferramentaEsclarecimento))&&r.memoria){
      const filtrosDuraveis=projetarMemoriaDuravel(r.memoria,{guardarBusca:pilotoOportunidades})
      if(!await lerMemoria('preparar',filtrosDuraveis))return null
    }
    // Dados da empresa mostrados sem a IA não entram no histórico que ela lê.
    if(memoria&&!agente)lembrar({estado:memoria.estado},mostradas.slice(0,5))
    if(memoria)await memoria.guardar(pergunta,textoDados?'[Mostrei os dados pedidos sobre '+interno.assunto+'.]':r.texto)
    return {interacao:p_interacao,texto:r.texto,assunto:r.assunto,filtro:r.filtro,validar,marco,confirmarMemoria:()=>lerMemoria('confirmar')}
  }
}

