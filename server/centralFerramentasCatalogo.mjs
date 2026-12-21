import { urlCompras, linhaDeCompra, precoValido } from './precos.js'
import { lerIndicePca, buscarIndicePca, combinarIndicePcaAno } from './mercado-pca-produto.js'

const raiz = 'https://licitaforce.com.br/app'
export const normal = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
const dinheiro = n => n == null ? 'não divulgado' : Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const data = d => d?.slice(0,10).split('-').reverse().join('/') || 'sem data'
const dia = (d,fuso) => new Date(d).toLocaleDateString('sv-SE',{timeZone:fuso})
const hora = (d,fuso) => d ? new Date(d).toLocaleString('pt-BR',{timeZone:fuso,dateStyle:'short',timeStyle:'short'}) : 'não informada'
const limpar = s => String(s || '').replace(/(?:https?:\/\/|www\.)\S+|[\r\n]/gi,' ').trim()
const ufs = 'AC:acre|AL:alagoas|AP:amapa|AM:amazonas|BA:bahia|CE:ceara|DF:distrito federal|ES:espirito santo|GO:goias|MA:maranhao|MT:mato grosso|MS:mato grosso do sul|MG:minas gerais|PA:para|PB:paraiba|PR:parana|PE:pernambuco|PI:piaui|RJ:rio de janeiro|RN:rio grande do norte|RS:rio grande do sul|RO:rondonia|RR:roraima|SC:santa catarina|SP:sao paulo|SE:sergipe|TO:tocantins'.split('|').map(x=>x.split(':')).sort((a,b)=>b[1].length-a[1].length)
const esferas = {municipal:'M',estadual:'E',federal:'F',distrital:'D'}
const controle = id => /^(\d{14})-1-0*(\d{1,9})\/(\d{4})$/.exec(id)
export function links(id) {
  const m=controle(id)
  if(!m) return null
  const [,cnpj,seq,ano]=m, slug=cnpj+'/'+ano+'/'+seq
  return {oficial:'https://pncp.gov.br/app/editais/'+slug,app:raiz+'/oportunidades/'+slug,
    consulta:'https://pncp.gov.br/api/consulta/v1/orgaos/'+cnpj+'/compras/'+ano+'/'+seq,
    arquivos:'https://pncp.gov.br/api/pncp/v1/orgaos/'+cnpj+'/compras/'+ano+'/'+seq+'/arquivos'}
}
const trocaProduto = /^(?:(?:e |tem |ha |(?:tem )?alguma[s]? |existe[m]? )?de\s+)(\S.+)$/
const temMesmo = /^(?:tem(?: mais)?|quais(?: sao)?|pode pesquisar|continua|me mostra)$/
const estadoSo = t => ufs.some(([sigla,nome])=>t===sigla.toLowerCase()||t===nome)
const periodoSo = /^(?:e )?(?:na |no |para (?:a |o )?)?(?:amanha|hoje|proxim[ao] (?:semana|mes))$/
const buscaPersonalizada = /\b(?:oportunidades? (?:compativeis|(?:que )?combinam|para (?:a |o )?minha empresa)|(?:meu|minha) radar|recomend\w* para (?:a |o )?minha empresa|compativeis com meus produtos)\b/
const buscaDireta = /\b(?:editai[sl]?|edital|oportunidades?|licitac(?:ao|oes)|preg(?:ao|oes)|dispensas?(?: eletronicas?)?|inexigibilidad(?:e|es))\b/
const informatica = /^(?:(?:produtos|equipamentos|suprimentos|materiais) de )?informatica$/
export function filtros(pergunta, anterior={}) {
  let t=normal(pergunta).replace(/[?!.,;]+$/,'')
  const refina=!!Object.keys(anterior).length&&(trocaProduto.test(t)||temMesmo.test(t)||estadoSo(t)||periodoSo.test(t))||/^(agora|e |somente|so |apenas|filtr|acima|mais de|nesse|nessa)|\b(dess[ae]s?|mesm[oa])\b/.test(t)
  const f=refina?{...anterior}:{}
  for(const [uf,nome] of ufs) {
    const re=new RegExp('\\b(?:para (?:o |a )?|no |em |do |de |na |estado (?:de |do )?)?(?:'+(uf==='PA'?'para(?=$|,)|pa':uf.toLowerCase()+'|'+nome)+')\\b')
    if(re.test(t)){ f.uf=uf;t=t.replace(re,' ');break }
  }
  const municipio=t.match(/\b(?:no |em )?municipio de ([a-z][a-z -]{1,79}?)(?=$|,|\s+(?:para|hoje|amanha|somente|apenas|nesta|na)\b)/)
  if(municipio){f.municipio=municipio[1].trim();t=t.replace(municipio[0],' ')}
  const esfera=t.match(/\b(municipal|estadual|federal|distrital|municipais|estaduais|federais|distritais)\b/)
  if(esfera) { f.esfera=esferas[esfera[1].replace(/ais$/,'al')];t=t.replace(/(?:somente |so |apenas )?(?:na |da |de )?(?:esfera )?(municipal|estadual|federal|distrital)\b/,' ') }
  const v=t.match(/(?:acima de|mais de|superior a|maiores? (?:de|que))\s*(?:r\$\s*)?([\d.,]+)\s*(milhoes|milhao|mil)?/)
  if(v) {f.min=Number(v[1].replaceAll('.','').replace(',','.'))*(v[2]==='mil'?1000:v[2]?1e6:1);t=t.replace(v[0],' ')}
  if(/(?:nesta|esta|essa) semana/.test(t)) f.dia=4
  else if(/proxima semana/.test(t)) f.dia=2
  else if(/proximo mes/.test(t)) f.dia=3
  else if(/amanha|hoje/.test(t)) f.dia=t.includes('amanha')?1:0
  const tProduto=t.replace(/\b(?:(?:para|ate) )?(?:amanha|hoje|proxima semana|proximo mes|(?:nesta|esta|essa) semana)\b/g,' ').replace(/\s+/g,' ').trim()
  const modalidade=tProduto.match(/\b(dispensas? eletronicas?|preg(?:ao|oes) eletronicos?|preg(?:ao|oes) presencia(?:l|is)|inexigibilidad(?:e|es))\b/)?.[0]
  if(modalidade)f.modalidade=modalidade.startsWith('dispensa')?8:modalidade.includes('eletronic')?6:modalidade.includes('presencia')?7:9
  const termo=(refina?tProduto.match(trocaProduto)?.[1]:null) ?? tProduto.match(/(?:editais|licitacoes|oportunidades?|licitacao|pregoes(?: eletronicos| presenciais)?|pregao(?: eletronico| presencial)?|dispensas?(?: eletronicas?)?|inexigibilidad(?:e|es)|comprar|compra|preco medio(?: homologado)?|precos?|produto|materiais? de consumo)\s+(?:(?:abert[ao]s?|para mim|public[ao]s?)\s+)*(?:de |para |sobre |do |da )?(.+)/)?.[1]
    ?.split(/,|\b(?:somente|apenas|acima|hoje|amanha|para amanha|no proximo|ano que vem|nos ultimos|no meu|do meu|para o proximo)\b/)[0].replace(/\b(no|na|de|do|em|para|estado|com)\s*$/,'').trim()
  if(termo && !/^(dess[ae]|ess[ae]|esse|da minha|meu |minha |temos|ha |existem|compativeis|em aberto|abert[ao]s|para$)/.test(termo)) f.termo=termo.replace(/\s+(?:acontecerao|acontecem|serao|ocorrem|ocorrerao)\s*$/,'').trim().slice(0,100)
  return f
}
async function esferaReal(x,fetcher,signal) {
  if(x.esfera) return x.esfera
  const url=links(x.controle)?.consulta
  if(!url) return null
  try {
    const r=await fetcher(url,{signal,redirect:'error'})
    if(!r.ok)return null
    const c=await r.json()
    return c.numeroControlePNCP===x.controle ? c.orgaoEntidade?.esferaId : null
  } catch { return null }
}
export async function pesquisar(f,rpc,fetcher,fuso,catalogo=false) {
  const perfil=f.personalizada===true
  if(!perfil && informatica.test(f.termo||'')&&!f.uf)return {texto:'Para qual estado você gostaria que eu pesquisasse?',memoria:{filtros:f,itens:[],aguarda:'uf'}}
  const r=await (catalogo&&!perfil ? rpc('consultora_catalogo',f) : rpc('consultora_buscar',{p_termo:f.termo||'',p_uf:f.uf||'',p_dia:f.dia??null,p_min:f.min??null,p_perfil:perfil,...(f.modalidade?{p_modalidade:f.modalidade}:{}),...(f.municipio?{p_municipio:f.municipio}:{})})).catch(()=>null)
  if(!r)return {texto:'Não consegui consultar a base de oportunidades agora. Posso tentar de novo com os mesmos filtros.',motivo:'falha_consulta',memoria:{filtros:f,itens:[]}}
  if(r.refinar)return {texto:'Qual produto ou serviço devo procurar?',memoria:{filtros:f,itens:[],aguarda:'produto'}}
  let lista=r.lista||[]
  const total=r.total??lista[0]?.total??0
  let incertas=0
  if(f.esfera&&!r.catalogo) {
    const signal=AbortSignal.timeout(5000)
    const verificadas=[]
    for(let i=0;i<lista.length&&verificadas.length<3;i+=4){
      const fatia=lista.slice(i,i+4)
      const ids=await Promise.all(fatia.map(x=>esferaReal(x,fetcher,signal)))
      incertas+=ids.filter(x=>!x).length
      verificadas.push(...fatia.filter((x,j)=>ids[j]===f.esfera))
      if(signal.aborted)break
    }
    lista=verificadas
  }
  const itens=lista.slice(0,3)
  const memoria={filtros:f,itens}
  const alvo=[f.termo,f.municipio,f.uf,Object.keys(esferas).find(k=>esferas[k]===f.esfera),f.min!=null?'acima de '+dinheiro(f.min):'',['hoje','amanhã','próxima semana','próximo mês','esta semana'][f.dia]].filter(Boolean).join(' · ')
  if(perfil&&!r.perfil&&!lista.length)return {texto:'Qual produto ou serviço você comercializa? Com essa informação posso consultar as oportunidades disponíveis.',memoria:{...memoria,aguarda:'produto'}}
  const linhas=[(perfil?'Radar':'Oportunidades')+' · '+alvo+' · '+data(r.data_alvo??r.hoje)+(r.data_fim?' a '+data(r.data_fim):''),
    f.esfera?lista.length+' resultado(s) com esfera confirmada na amostra de até 15. '+(incertas?'Há órgãos sem confirmação.':''):(r.totalLimitado?'Pelo menos ':'')+total+' oportunidade(s) em aberto.' ]
  if(!itens.length&&r.parcial) return {texto:'Não encontrei oportunidades na parte da base que consegui consultar. A consulta ainda não cobre todos os resultados.',memoria}
  if(!itens.length) return {texto:'Não encontrei oportunidades '+(perfil?'no seu Radar ':'')+'para estes filtros'+(alvo?': '+alvo:'.'),memoria}
  if(r.parcial)linhas.push('A cobertura disponível para esses filtros é parcial.')
  itens.forEach((x,i)=>{
    const l=links(x.controle)
    linhas.push((i+1)+'. '+[x.orgao,x.municipio,x.uf,x.modalidade,x.numero].filter(Boolean).map(limpar).join(' · '),
      limpar(x.objeto)+' · '+dinheiro(x.valor),
      'Início das propostas '+hora(x.abertura,fuso)+' · encerramento '+hora(x.encerramento,fuso),
      (i===0?(perfil?'Priorize a maior pontuação do Radar.':'Verifique primeiro este prazo de encerramento.'):'')+(l?'\n'+l.oficial+'\n'+l.app:''))
  })
  return {texto:linhas.join('\n'),memoria}
}

export function certidoes(c) {
  if(!c?.total)return 'Não há certidões cadastradas. Adicione os documentos com validade para eu conferir. '+raiz+'/documentos'
  const limite=new Date(c.hoje+'T00:00:00Z');limite.setUTCDate(limite.getUTCDate()+15)
  const linhas=[data(c.hoje)+' · '+c.vencidas+' vencidas, '+c.proximas+' vencem em até 15 dias, '+(c.total-c.sem_data-c.vencidas-c.proximas)+' válidas por mais de 15 dias e '+c.sem_data+' sem validade informada.']
  for(const x of (c.lista||[]).slice(0,8)){
    const acao=!x.validade?'cadastre a validade':x.validade<c.hoje?'vencida, renove':x.validade<=limite.toISOString().slice(0,10)?'vence em breve, programe a renovação':'válida'
    linhas.push(limpar(x.nome)+' · '+data(x.validade)+' · '+acao)
  }
  linhas.push('Baseado no último cadastro. Para identificar o que falta, indique o edital. '+raiz+'/documentos')
  return linhas.join('\n')
}

async function mercado(t,f,memoria,fetcher,hoje) {
  const cod=t.match(/\b(catmat|catser|pdm)\s*(\d{2,10})/)
  const produto=cod?{tipo:cod[1],codigo:cod[2]}:memoria.produto
  if(!produto)return {texto:'Qual o código CATMAT, CATSER ou PDM do produto? Assim comparo itens da mesma especificação.',memoria:{...memoria,filtros:f,consulta:t}}
  if(/meu estado/.test(t)&&!f.uf)return {texto:'Em qual estado devo pesquisar?',memoria:{...memoria,produto,consulta:t}}
  const inicio=new Date(hoje+'T00:00:00Z');inicio.setUTCMonth(inicio.getUTCMonth()-6)
  const de=inicio.toISOString().slice(0,10)
  const url=urlCompras(produto.tipo==='catser'?'S':'M',produto.codigo,{uf:f.uf,de,ate:hoje,exato:produto.tipo!=='pdm'})
  const r=await fetcher(url,{signal:AbortSignal.timeout(9000)})
  if(!r.ok)throw Error('Fonte indisponível')
  const j=await r.json()
  const linhas=j.resultado.map(linhaDeCompra).filter(x=>precoValido(x)&&x.data?.slice(0,10)>=de&&x.data.slice(0,10)<=hoje&&(!f.uf||x.uf===f.uf))
  const ranking=/ganh|concorrent|vencedor/.test(t)
  const valores=new Map()
  for(const x of linhas) {
    const k=ranking?(String(x.cnpj||'').replace(/\D/g,'').length===14?x.fornecedor:null):[x.unidade,x.capacidade,x.medida].filter(Boolean).join(' ')
    if(!k)continue
    const v=valores.get(k)||{n:0,soma:0};v.n++;v.soma+=x.preco;valores.set(k,v)
  }
  const saida=[produto.tipo.toUpperCase()+' '+produto.codigo+' · '+(f.uf||'Brasil')+' · '+data(de)+' a '+data(hoje),
    ranking?'Fornecedores por registros de itens homologados':'Média simples de preços unitários homologados']
  for(const [k,v] of [...valores].sort((a,b)=>b[1].n-a[1].n).slice(0,5))saida.push(limpar(k)+' · '+v.n+' registros'+(ranking?'':' · '+dinheiro(v.soma/v.n)))
  if(!valores.size)saida.push('Nenhum resultado comparável localizado.')
  saida.push('Compras.gov.br · '+(j.totalPaginas>1?'amostra da primeira página.':'cobertura limitada ao catálogo consultado.'))
  return {texto:saida.join('\n'),memoria:{...memoria,produto,filtros:f,consulta:null}}
}

async function planos(f,hoje) {
  const ano=Number(hoje.slice(0,4))+1
  const [base,anual]=await Promise.all([lerIndicePca('server/dados-pca/indice.json'),lerIndicePca('server/dados-pca/anos/ano-'+ano+'.json')])
  const idx=combinarIndicePcaAno(base,anual,ano,hoje)
  if(!idx||!f.termo)return {texto:'Preciso do nome do produto e de cobertura do plano anual para '+ano+'.'}
  const p=buscarIndicePca(idx,{...f,ano},hoje)
  const saida=['PCA '+ano+' · intenções de compra, ainda sem garantia de publicação. Cobertura parcial de '+data(p.dataColeta)+'.']
  for(const o of (p.orgaos||[]).slice(0,4)){
    const item=o.itens[0]
    if(item)saida.push([o.nome,item.descricao,dinheiro(item.valorEstimado),data(item.dataDesejada),item.url].join(' · '))
  }
  if(saida.length===1)saida.push('Não encontrei itens para esse termo na base disponível.')
  return {texto:saida.join('\n'),memoria:{filtros:f}}
}

export async function executarFerramenta({pergunta,a,perm,anterior,rpc,fetcher=fetch,agora=new Date(),previa=false,catalogo=false}) {
  let t=normal(pergunta)
  const fuso=a.fuso||'America/Sao_Paulo'
  const hoje=dia(agora,fuso)
  const memoria=anterior?.memoria||{}
  // Continua somente no assunto do mesmo autor/grupo e volta a verificar a
  // permissao existente antes de ler qualquer dado interno.
  if(anterior?.ferramenta==='certidoes' && /^(?:e )?(?:as |quais (?:estao |sao )?as )?(?:vencidas|a vencer|proximas|validas)[.!?]*$/.test(t))t='certidoes '+t
  if(anterior?.ferramenta==='semana' && /^(?:e )?(?:quais|tem mais|me mostra)[.!?]*$/.test(t))t='prioridades da semana '+t

  const resposta=(ferramenta,texto,m={})=>({ferramenta,texto,memoria:m,ia:false})
  const privado=(pagina='agentes/whatsapp')=>resposta('privado','Essa consulta precisa de acesso individual. Confira no painel autenticado da empresa. '+raiz+'/'+pagina)
  const bloqueada=()=>resposta('permissao','Esta ferramenta está desativada para o grupo. O administrador pode revisar as permissões.')
  if(/voce (e|eh) (um |uma )?(ia|pessoa|robo|humano)|quem (e )?voce|voce e real/.test(t))return resposta('identidade','Sou '+a.nome+', assistente automatizado do LicitaForce.')
  if(/projec|fatur|financeir|receita|lucro|pagament|quanto (vendi|ganhei|recebi)|valor(es)? (contratado|homologado)|meta|saldo/.test(t))return a.financeiro?privado():bloqueada()
  if(/cpf|salario|senha|chave de|dados pessoais|telefone|conta bancaria|documentos? (da|de|minha)|mand[ae].*certid|envi[ae].*certid/.test(t))return privado('documentos')
  const itens=memoria.itens||[]
  const pos=t.match(/\b(primeir[ao]|segund[ao]|terceir[ao]|[123])\b/)?.[1]
  const indice=pos?(/primeir|1/.test(pos)?0:/segund|2/.test(pos)?1:2):memoria.indice??(itens.length===1?0:null)
  const item=itens[indice]
  if(/^(confirmo|confirmar|pode confirmar)[.! ]*$/.test(t)){
    if(previa||!perm.executar||!memoria.pendente||!anterior?.evento)return resposta('confirmacao','Não há ação autorizada pendente para você.')
    const r=await rpc('consultora_confirmar',{p_evento:anterior.evento})
    if(!r?.gravados&&!r?.anteriores)return resposta('confirmacao','A confirmação expirou ou já foi usada. Faça o pedido novamente.')
    return resposta(r.tipo,'Registro confirmado · '+r.tipo+' · '+r.gravados+' novo(s)'+(r.anteriores?' · '+r.anteriores+' já existiam.':'.'),{...memoria,pendente:null})
  }
  if(/^cancel(ar|o)[.! ]*$/.test(t))return resposta('cancelar','Não vou executar essa ação.')
  if(/\b(coloqu?e?|coloca|colocar|adicion\w*|inclu\w*|arquiv[ae]\w*|crie|criar|cria|me avise|me lembre|agend\w*|lembrete)\b/.test(t)&&/funil|arquiv[ae]|tarefa|avis[eao]|lembr|agend/.test(t)){
    if(previa)return resposta('previa','Prévia sem execução. Nenhum registro foi alterado.')
    if(!perm.executar||!a.executar)return bloqueada()
    let ac, titulo
    if(/funil|arquiv[ae]/.test(t)){
      if(!a.processos||!a.radar)return bloqueada()
      const varios=/essas|todas|tres|[23] oportunidades/.test(t)
      if(!itens.length||(!varios&&!item))return resposta('selecao','Qual oportunidade da pesquisa você quer usar?',memoria)
      const alvos=varios?itens:[item]
      if(/tres|3 oportunidades/.test(t)&&alvos.length!==3)return resposta('selecao','Não há três resultados na última lista. Selecione pelo número.',memoria)
      ac={tipo:t.includes('arquiv')?'arquivar':'adicionar',controles:alvos.map(x=>x.controle)}
      titulo=(ac.tipo==='arquivar'?'Arquivar no Radar':'Adicionar ao funil')+' — '+alvos.map(x=>limpar(x.orgao)+' '+x.numero).join(', ')
    } else {
      if(!a.rotina)return bloqueada()
      const tarefa=t.includes('tarefa')
      const m=t.match(/\b(?:as |a |pelas )(\d{1,2})(?:h|:(\d{2}))?\b/)
      const d=new Date(hoje+'T00:00:00Z')
      if(t.includes('amanha'))d.setUTCDate(d.getUTCDate()+1)
      if((!tarefa||m||/amanha|hoje|dia |feira/.test(t))&&(!m||Number(m[1])>23||Number(m[2])>59||!/amanha|hoje/.test(t)))return resposta('horario','Indique o dia e a hora, por exemplo “amanhã às 8h”, junto com a tarefa.')
      const quando=m?d.toISOString().slice(0,10)+'T'+m[1].padStart(2,'0')+':'+(m[2]||'00'):null
      const assunto=pergunta.replace(/^.*?(?:sobre |tarefa[: ]+|de que )/i,'').slice(0,160)
      if(/prego|pregao/.test(t)){
        const semana=await rpc('consultora_empresa',{p_tipo:'semana'})
        const sessoes=semana.lista?.filter(x=>x.tipo==='sessão'&&x.prazo&&dia(x.prazo,fuso)===quando?.slice(0,10))||[]
        if(!sessoes.length)return resposta('agenda','Não encontrei sessões cadastradas para essa data. Confira a agenda antes de criar o lembrete. '+raiz+'/prazos')
      }
      ac={tipo:tarefa?'tarefa':'lembrete',quando,titulo:assunto}
      titulo=(tarefa?'Criar tarefa':'Agendar lembrete no grupo')+' — '+limpar(assunto)+(quando?' · '+data(quando)+' '+quando.slice(11)+' ('+fuso+')':'')
    }
    return resposta('confirmacao',titulo+'? Responda “confirmo” em até 10 minutos ou “cancelar”.',{...memoria,pendente:ac})
  }
  if(/certid|\bcnd\b|\bcndt\b/.test(t)&&!/exigid|edital/.test(t)){
    if(!a.documentos)return bloqueada()
    if(!perm.internos)return privado('documentos')
    return resposta('certidoes',certidoes(await rpc('consultora_empresa',{p_tipo:'certidoes'})))
  }
  if(!buscaDireta.test(t)&&!buscaPersonalizada.test(t)&&!(memoria.filtros&&periodoSo.test(t.replace(/[?!.,;]+$/,'')))&&/semana|tarefas|agenda|resolver|pendencias|prazos de hoje|preciso fazer|compromissos/.test(t)){
    if(!perm.internos)return privado('prazos')
    const s=await rpc('consultora_empresa',{p_tipo:'semana'})
    const lista=(s.lista||[]).filter(x=>x.tipo==='tarefa'?a.rotina:x.tipo==='certidão'?a.documentos:a.processos)
    return resposta('semana',lista.length?'Prioridades em '+data(s.hoje)+' · atrasos recentes e próximos 7 dias\n'+lista.slice(0,10).map(x=>(x.prazo?hora(x.prazo,fuso):'Sem data')+' · '+x.tipo+' · '+limpar(x.titulo).slice(0,80)).join('\n')+'\n'+raiz+'/prazos':'Não encontrei compromissos cadastrados nesse período para os assuntos liberados.')
  }
  if(memoria.consulta&&(/^(catmat|catser|pdm|em |no |na )/.test(t)||t.length===2)) t=memoria.consulta+' '+t
  const verLista=/^(?:me (?:mostra|mostre|manda|mande)|(?:mostra|mostre|lista|liste|manda|mande)) (?:os |esses |estes )?editais[.!?]*$/.test(t) && !!memoria.filtros
  const f=verLista?{...memoria.filtros}:filtros(t,memoria.filtros)
  if(buscaPersonalizada.test(t)){f.personalizada=true;delete f.termo}
  else if(buscaDireta.test(t)&&!verLista)delete f.personalizada
  const respostaProduto=memoria.aguarda==='produto'&&/^(?:[\p{L}\d][\p{L}\d ,/()-]{1,80})[.!]?$/u.test(t)&&!buscaDireta.test(t)&&!buscaPersonalizada.test(t)
  if(respostaProduto){f.termo=t.replace(/[.!]$/,'');delete f.personalizada}
  const curta=t.replace(/[?!.,;]+$/,'')
  const continuaBusca=!!memoria.filtros&&(estadoSo(curta)||temMesmo.test(curta)||periodoSo.test(curta)||!!f.termo&&trocaProduto.test(curta))
  if(/quem .*ganha|concorrent|preco medio|historico de preco|vencedor|compras homologadas/.test(t)){
    if(!a.mercado)return bloqueada()
    return {ferramenta:'precos',...await mercado(t,{...memoria.filtros,...f},memoria,fetcher,hoje)}
  }
  if(/contratacoes futuras|pretendem comprar|plano anual|\bpca\b|proximo ano/.test(t)){
    if(!a.mercado)return bloqueada()
    return {ferramenta:'pca',...await planos(f,hoje)}
  }
  if(/vale mais|melhor|priorizar/.test(t)&&itens.length){
    if(memoria.filtros?.personalizada&&!perm.internos)return privado('agentes/radar')
    const x=itens.slice().sort((x,y)=>(y.pontuacao??0)-(x.pontuacao??0)||Date.parse(x.encerramento)-Date.parse(y.encerramento))[0]
    return resposta('prioridade','Eu verificaria primeiro a opção '+(itens.indexOf(x)+1)+' · '+limpar(x.orgao)+'. '+(x.pontuacao!=null?'Compatibilidade '+x.pontuacao+'/100. ':'')+'Encerra em '+hora(x.encerramento,fuso)+'. Antes de decidir, confira habilitação, entrega e custos.',{...memoria,indice:itens.indexOf(x)})
  }
  if(/\bedital\b|anexo|termo de referencia|prazo de entrega|requisitos tecnicos|documentos exigidos|itens da|checklist/.test(t)&&!/(edital de|buscar edital|pesquis)/.test(t)){
    if((!catalogo||memoria.filtros?.personalizada)&&!a.radar)return bloqueada()
    if(memoria.filtros?.personalizada&&!perm.internos)return privado('agentes/radar')
    const l=links(item?.controle)
    if(!l)return resposta('selecao','De qual oportunidade você precisa? Indique a posição na última lista ou pesquise pelo objeto.',memoria)
    const origem=l.oficial+'\n'+l.app
    const selecao={...memoria,indice}
    if(/resum|exig|tecnic|entrega|checklist/.test(t)){
      const leitura=await rpc('leitura',{controle:item.controle})
      const trechos=Object.values(leitura||{}).flat().filter(x=>x?.trecho?.conferido&&x.trecho.pagina).slice(0,5)
      return resposta('leitor',(trechos.length?trechos.map(x=>'Pág. '+x.trecho.pagina+' · '+limpar(x.exigencia||x.trecho.texto).slice(0,160)).join('\n'):'Ainda não há leitura conferida para essa compra. Abra o Leitor para verificar o PDF.')+'\n'+origem,selecao)
    }
    const arq=await fetcher(l.arquivos,{signal:AbortSignal.timeout(6000)}).then(r=>r.ok?r.json():[]).catch(()=>[])
    const lista=Array.isArray(arq)?arq.filter(x=>x.statusAtivo!==false&&Number.isInteger(Number(x.sequencialDocumento))).slice(0,4):[]
    return resposta('edital',[limpar(item.objeto),origem,...lista.map(x=>limpar(x.titulo||x.tipoDocumentoNome)+' · '+l.arquivos+'/'+Number(x.sequencialDocumento))].join('\n'),selecao)
  }
  if(buscaDireta.test(t)||buscaPersonalizada.test(t)||respostaProduto||continuaBusca||memoria.filtros&&((!!memoria.filtros.termo&&trocaProduto.test(t))||/^(agora|e |somente|so |apenas|filtr|acima)/.test(t)||(/\b(?:dess[ae]s|del[ae]s)\b/.test(t)&&(f.esfera||f.uf||f.min!=null)))){
    if((!catalogo||f.personalizada===true)&&!a.radar)return bloqueada()
    if(f.personalizada===true&&!perm.internos)return privado('agentes/radar')
    const r=await pesquisar(f,rpc,fetcher,fuso,catalogo)
    return {ferramenta:'pesquisa',...r}
  }
  if(!perm.internos)return privado()
  return null
}
