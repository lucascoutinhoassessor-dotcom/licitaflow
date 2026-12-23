import {setTimeout as aguardar} from 'node:timers/promises'
import { ambientePca, carregarIndicePca, lerConsultaPca } from './mercado-pca.js'
import { buscarIndicePca } from './mercado-pca-produto.js'
import { chaveDosAgentes } from './iaPlataforma.js'
import { conversarIA } from './iaCliente.js'
import {credencialGratuitaValida, criarPlanejamentoGratuito, planoPrecoDireto, reservadoNoPlanejador} from './centralCotaGratuita.mjs'
import { buscarCompras, filtrarLinhas, lerFiltrosPreco, linhaDeCompra, precoValido, precosPorUnidade } from './precos.js'
import { pesquisarCentralCatalogo } from './centralCatalogo.mjs'
import { executarOrquestrador, planejarComSdk, projetarMemoriaDuravel } from './centralOrquestrador.mjs'

const ferramentasConhecidas=['oportunidades','edital','precos','pca']


// Serviço de aplicação: recebe o envelope já verificado pelo callback existente.
import { FALAS, interpretarConversa } from './centralConversa.mjs'
import { SEGMENTO } from './centralIntencoes.mjs'
import { ASSUNTOS_WHATSAPP, formatarDadosEmpresa } from './centralDadosEmpresa.mjs'

export function criarMotorCentral({ bancoAgentes, segredoAgentes, pesquisarCatalogo = pesquisarCentralCatalogo,
  fetcher = fetch, agora = Date.now, versao, registrarModelo, umaTentativaModelo = false, perfilCotaGratuita, pilotoOportunidades=false, envPca = ambientePca() } = {}) {
  if(typeof bancoAgentes!=='function'||!segredoAgentes)throw new TypeError('Configuração do motor ausente')

  return async ({entrada,canal,chamar,signal})=>{
    const {ator,evento,grupo,instancia,pergunta}=entrada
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
    // Conversa individual: frases comuns são resolvidas aqui, sem IA. O que sobrar segue
    // para o planejador gratuito, se o Master o tiver habilitado; nunca fica sem resposta.
    const buscaAnterior=anterior?.filtros?.oportunidades
    const conversa=pilotoOportunidades&&!planoReferencia?interpretarConversa(pergunta,{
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
    if(!planoLocal&&!falaLocal)try {
      if(fonteExclusiva){
        const r=await fonteExclusiva(escopo)
        config=r?.config;perfil=r?.perfil
      }else config=await chaveDosAgentes({banco:bancoAgentes,segredo:segredoAgentes,org:escopo.org})
    } catch {}
    const comPrazo=(url,op={})=>fetcher(url,{...op,signal:op.signal?AbortSignal.any([signal,op.signal]):signal})
    if(perfilCotaGratuita!==undefined&&!credencialGratuitaValida(config,perfil,agora()))config=null
    const reservar=async()=>await chamar('central_reservar_modelo',{p_interacao,p_provedor:config.provedor,p_modelo:config.modelo})===true
    let reservaRecusada=!!config&&!await reservar()
    if(reservaRecusada)config=null
    // Conversa individual sem a chave gratuita exclusiva: vale a IA que o Master já ativou para os agentes,
    // com o limite mensal dela e a liberação do Gemini por empresa.
    let peloAgente=false
    if(!config&&fonteExclusiva&&pilotoOportunidades&&!planoLocal&&!falaLocal&&!reservadoNoPlanejador({pergunta})){
      config=await chaveDosAgentes({banco:bancoAgentes,segredo:segredoAgentes,org:escopo.org}).catch(()=>null)
      if(config){
        reservaRecusada=!await reservar()
        if(reservaRecusada)config=null
        // Modelos que raciocinam gastam parte do teto antes de escrever o plano.
        else{peloAgente=true;config={...config,folga:true}}
      }
    }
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
    const planejamentoSeguro=config&&!peloAgente&&perfilCotaGratuita!==undefined?criarPlanejamentoGratuito({config,perfil,revalidarCredencial:fonteExclusiva?async()=>{const atual=await fonteExclusiva(escopo);return atual?.perfil?.impressao===perfil.impressao&&atual.perfil.projeto_ref===perfil.projeto_ref}:undefined,interacao:p_interacao,chamar,fetcher:comPrazo,signal,registrarModelo,agora}):planejamento
    // Só a empresa do turno, já conferida pelo banco. Falha de leitura não vira "sem palavras-chave".
    let palavras=null
    const lerPalavras=async()=>{
      const [e]=await (await bancoAgentes('empresas?id=eq.'+escopo.empresa+'&org_id=eq.'+escopo.org+'&ativa=is.true&select=palavras_chave&limit=1')).json()
      if(!Array.isArray(e?.palavras_chave))throw Error('empresa_indisponivel')
      return [...new Set(e.palavras_chave.map(x=>String(x??'').replace(/[;,]/g,' ').replace(/\s+/g,' ').trim()).filter(x=>x.length>1))].slice(0,10)
    }
    let consultado=false, planejou=!!planoLocal
    const planejarModelo=async pedido=>{const p=await planejamentoSeguro(pedido);planejou=true;return p}
    let r=falaLocal?{codigo:'conversa',texto:falaLocal}:(planoLocal||config)?await executarOrquestrador({pergunta,escopo,anterior,agora:agora(),
      planejar:planoLocal?async()=>planoLocal:planejarModelo, atualizar:async({tool})=>tool&&!await consultaOk(tool)?null:
       {escopo,ativo:true,participante:true,canal:true,plano:true,limiteRestante:3,ferramentas},
      contaConsulta:({ferramentas})=>selar(ferramentas),
      servicos:{oportunidades:async({args})=>{
        let f=args
        if(args.termo===SEGMENTO){
          palavras=await lerPalavras()
          if(!palavras.length)return {indisponivel:true}
          f={...args,termo:palavras.join('; ')}
        }
        const dado=await pesquisarCatalogo({a:{org_id:escopo.org,grupo},interacao:p_interacao,chamar,fetcher:comPrazo,f,agora:new Date(agora())})
        if(!dado||dado.refinar||dado.indisponivel)return {indisponivel:true}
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
      }}}):{codigo:'indisponivel',texto:reservaRecusada?'Não consegui reservar o uso de IA para esta pergunta. Você pode consultar os dados no painel.':'Não consegui interpretar a pergunta agora. Tente novamente em instantes.'}
    if(pilotoOportunidades&&!consultado&&((r.codigo==='indisponivel'&&!planejou)||(r.codigo==='esclarecer'&&!planoLocal&&!r.memoria)))
      r={codigo:'conversa',texto:FALAS.naoEntendi}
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
      ...(textoDados?[lerDados().then(d=>d?.estado==='consultado')]:[])])).every(Boolean)
    if(r.codigo==='negado'||!await validar())return null
    if(r.codigo==='indisponivel'||r.codigo==='parcial')await marco('falha_processamento').catch(()=>false)
    const fase = consultado ? 'consulta_executada' : 'resposta_sem_consulta'
    if(await marco(fase)!==true)return null
    if((r.codigo==='respondida'||(r.codigo==='esclarecer'&&r.ferramentaEsclarecimento))&&r.memoria){
      const memoria=projetarMemoriaDuravel(r.memoria,{guardarBusca:pilotoOportunidades})
      if(!await lerMemoria('preparar',memoria))return null
    }
    return {interacao:p_interacao,texto:r.texto,assunto:r.assunto,filtro:r.filtro,validar,marco,confirmarMemoria:()=>lerMemoria('confirmar')}
  }
}

