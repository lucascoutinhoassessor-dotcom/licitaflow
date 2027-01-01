import { useEffect, useState } from 'react'
import { Aviso, Badge, Button, Campo, Input } from '@/components/ui'
import { fetchComSessao } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/format'

const estados={sem_autorizacao:'Sem autorização',autorizado:'Autorizado, sem vínculo',vinculado:'Vinculado',
  pausado:'Pausado',revogado:'Revogado',expirado:'Autorização expirada',indisponivel:'Indisponível',grupo_indisponivel:'Grupo indisponível'}
type Estado=keyof typeof estados
type Vista={estado:Estado;assistenteConfigurado?:boolean;expiraEm?:string|null;atividadeEm?:string|null;entregaEm?:string|null}
type Operacao='status'|'autorizar'|'autorizar_continuo'|'vincular'|'pausar'|'retomar'|'revogar'|'ligar'

const assuntos={certidoes:'Certidões',agenda:'Agenda',processos:'Processos',projecoes:'Finanças'}
type Dado={assunto:keyof typeof assuntos;autorizado:boolean;disponivel:boolean}

type Assistente={empresa:string|null;limite:number;ativo:boolean;proativas:boolean;oportunidades:boolean;hoje:number|null}

type IA={estado:keyof typeof textoIA}
const textoIA={
  ligada:'ligada. Usa a conexão dos agentes e o limite mensal dela.',
  sem_conexao:'desligada. Falta ativar uma conexão de IA para os agentes.',
  sem_limite:'desligada. Falta definir o limite mensal da conexão dos agentes.',
  nao_liberada:'desligada. Falta autorizar esta empresa a usar o Gemini dos agentes.',
}

// O que aconteceu com as últimas mensagens que chegaram do WhatsApp. Sem conteúdo.
type Recebida={etapa:string;em:string}
const etapas:Record<string,string>={respondida:'respondida',repetida:'repetida, já respondida',midia:'áudio, imagem ou arquivo: pedi para escrever',
  ignorado:'ignorada (mensagem do sistema ou sem texto)',limite:'recusada: limite do dia ou ajuste pendente',falha:'falhou ao consultar ou enviar',
  audiencia_inicial:'recusada: o grupo precisa ter só a pessoa e o número do assistente',acesso_http:'recusada: autorização do grupo inativa',
  acesso_nao_confirmado:'recusada: autorização do grupo inativa',evento_invalido:'descartada: chegou atrasada mais de uma hora',
  desligado:'recusada: WhatsApp desligado no Master',envio_desconhecido:'enviada sem confirmação do WhatsApp',
  aviso_enviado:'aviso de análise enviado',aviso_falhou:'aviso de análise não foi enviado pelo WhatsApp',
  ia_respondeu:'resposta escrita pela IA',ia_limite_mensal:'IA não usada: limite mensal da conexão ou outra cota atingida',
  ia_limite_provedor:'IA falhou: limite ou crédito no provedor',ia_ocupada:'IA falhou: provedor sobrecarregado',ia_demorou:'IA falhou: demorou demais',
  busca_falhou:'a busca de licitações falhou na base',busca_limite:'busca não feita: limite mensal da base de editais',
  ia_chave_recusada:'IA falhou: chave recusada pelo provedor',ia_sem_texto:'IA falhou: resposta vazia',ia_erro:'IA falhou: erro no provedor'}

/** O que impede o assistente de responder agora, em ordem de quem resolve primeiro. */
export function motivosParado(a:Assistente,vista?:Vista) {
  const teto=vista?.expiraEm&&!semPrazo(vista.expiraEm)?Math.min(3,a.limite):a.limite
  return [
    a.proativas&&'As notificações proativas estão ligadas e bloqueiam as respostas. Clique em Salvar para desligar.',
    !a.ativo&&'O assistente está pausado ou desativado. Ative em IA dos agentes.',
    !a.oportunidades&&'Falta marcar Pesquisar oportunidades em IA dos agentes.',
    vista?.estado==='pausado'&&'O piloto está pausado.',
    vista?.estado==='expirado'&&'A autorização do grupo venceu.',
    a.hoje!==null&&a.hoje>=teto&&(teto<a.limite?'A autorização temporária permite só 3 perguntas por dia. Revogue e autorize sem prazo.'
      :'O limite de hoje acabou. Aumente e salve para continuar agora.'),
  ].filter((m):m is string=>typeof m==='string')
}

// O banco representa a autorização sem prazo por um vencimento muito distante.
const semPrazo=(expira:string)=>Date.parse(expira)>Date.now()+366*86_400_000

export function PilotoCentralGrupoMaster({ org }: { org:string }) {
  const [vista,setVista]=useState<Vista>()
  const [carregando,setCarregando]=useState(false)
  const [erro,setErro]=useState(false)
  const [avisoLigar,setAvisoLigar]=useState('')
  const [motivoFora,setMotivoFora]=useState('')
  const [confirmar,setConfirmar]=useState(false)
  const [dados,setDados]=useState<Dado[]>()
  const [avisoDados,setAvisoDados]=useState('')
  const [assistente,setAssistente]=useState<Assistente>()
  const [semAssistente,setSemAssistente]=useState(false)
  const [ia,setIA]=useState<IA|null>(null)
  const [recebidas,setRecebidas]=useState<Recebida[]|null>(null)
  const [limite,setLimite]=useState('')
  const [avisoLimite,setAvisoLimite]=useState('')
  const chamada=async (operacao:Operacao|'dados'|'assistente',extra:{assunto?:string;autorizado?:boolean;limite?:number}={})=>{
    const r=await fetchComSessao('/api/push',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({acao:'wpp_central_piloto_individual',origem:'master_whatsapp',org,operacao,...extra})})
    if(!r.ok){const e=await r.json().catch(()=>null);throw new Error(typeof e?.error==='string'?e.error:'Piloto indisponível')}
    return r.json()
  }
  function mostrarAssistente(r:{assistente?:Assistente;piloto?:Vista|null;ia?:IA|null;recebidas?:Recebida[]|null}){
    if(!r?.assistente)throw new Error('Assistente não confirmado')
    setAssistente(r.assistente);setLimite(String(r.assistente.limite));setIA(r.ia??null);setRecebidas(r.recebidas??null)
    if(r.piloto?.estado&&Object.prototype.hasOwnProperty.call(estados,r.piloto.estado))setVista(r.piloto)
  }
  useEffect(()=>{
    let vivo=true
    chamada('assistente').then(r=>{if(vivo)mostrarAssistente(r)}).catch(e=>{if(vivo){setSemAssistente(true);setMotivoFora(e instanceof Error?e.message:'')}})
    return ()=>{vivo=false}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[org])
  async function salvarLimite(){
    setCarregando(true);setAvisoLimite('')
    try {
      mostrarAssistente(await chamada('assistente',{limite:Number(limite)}))
      setAvisoLimite('Salvo. Já vale para a próxima pergunta.')
    } catch {setAvisoLimite('Não foi possível salvar. Recarregue a página e tente de novo.')}
    finally {setCarregando(false)}
  }
  async function fazer(operacao:Operacao){
    setCarregando(true);setErro(false);setConfirmar(false)
    try {
      const r=await chamada(operacao)
      const status=operacao==='status'?r:await chamada('status')
      if(!status?.estado||!Object.prototype.hasOwnProperty.call(estados,status.estado))throw new Error('Status não confirmado')
      setVista(status)
    } catch {
      setVista(undefined);setErro(true)
    } finally {setCarregando(false)}
  }
  async function ligar(){
    setCarregando(true);setErro(false);setConfirmar(false);setAvisoLigar('')
    try {
      setVista(await chamada('ligar'))
      setAvisoLigar('Pronto! O assistente já responde neste grupo.')
      setDados(undefined);setSemAssistente(false)
      mostrarAssistente(await chamada('assistente'))
    } catch(e) {
      const m=e instanceof Error?e.message:'Não foi possível ligar.'
      setAvisoLigar(a=>a||m)
    } finally {setCarregando(false)}
  }
  async function mudarDados(assunto?:Dado['assunto'],autorizado?:boolean){
    setCarregando(true);setAvisoDados('')
    try {
      const r=await chamada('dados',assunto?{assunto,autorizado}:{})
      if(!Array.isArray(r?.dados))throw new Error('Liberação não confirmada')
      setDados(r.dados)
      if(assunto)setAvisoDados(`${assuntos[assunto]}: ${autorizado?'liberado':'desligado'}.`)
    } catch {
      setAvisoDados(assunto?'Não foi possível confirmar a alteração.':'Ainda indisponível. Aplique no Supabase o arquivo whatsapp-dados-empresa.sql.')
    } finally {setCarregando(false)}
  }
  const operacoes:Partial<Record<Estado,[Operacao,string]>>={
    sem_autorizacao:['autorizar','Autorizar por uma hora'],revogado:['autorizar','Autorizar por uma hora'],
    autorizado:['vincular','Vincular piloto'],vinculado:['pausar','Pausar piloto'],pausado:['retomar','Retomar piloto'],
  }
  const acao=vista?operacoes[vista.estado]:undefined
  const revogavel=vista&&['autorizado','vinculado','pausado','expirado','indisponivel'].includes(vista.estado)
  const limiteOk=/^\d{1,2}$/.test(limite)&&Number(limite)>=1&&Number(limite)<=60
  const motivos=assistente?motivosParado(assistente,vista):[]
  return <div className="mt-3 space-y-2">
    {!assistente&&<p role="status" className="rounded-lg border p-3"><strong>Assistente deste grupo:</strong> {semAssistente
      ?motivoFora&&motivoFora!=='Piloto indisponível'?motivoFora:'a consulta falhou. Recarregue para tentar de novo.':'consultando…'}</p>}
    {assistente&&<div className="space-y-2 rounded-lg border p-3">
      <strong>Assistente deste grupo</strong>
      <p>{assistente.empresa??'Empresa do grupo'}{assistente.hoje!==null&&` · ${assistente.hoje}${assistente.hoje>=30?' ou mais':''} de ${assistente.limite} perguntas hoje`}</p>
      {ia&&<p><strong>IA da conversa:</strong> {textoIA[ia.estado]??'não confirmada.'}{' '}
        {ia.estado!=='ligada'&&<a className="underline" href="/master/ias-agentes">Abrir IA dos agentes</a>}</p>}
      {recebidas
        ?<div><strong>Últimas mensagens recebidas</strong>{recebidas.length===0?<p>Nenhuma registrada ainda.</p>
          :<ul>{recebidas.map(r=><li key={r.etapa}>{formatarDataHora(r.em)}: {etapas[r.etapa]??'não respondida ('+r.etapa+')'}</li>)}</ul>}</div>
        :<p className="text-xs text-muted-foreground">Memória, ações e registro de mensagens: aplique no Supabase o arquivo whatsapp-conversa-ia.sql.</p>}
      {motivos.map(m=><Aviso key={m}>{m}</Aviso>)}
      <Campo rotulo="Perguntas por dia (1 a 60)" htmlFor={'limite-central-'+org}>
        <Input id={'limite-central-'+org} type="number" min={1} max={60} step={1} value={limite} onChange={e=>setLimite(e.target.value)}/>
      </Campo>
      <Button type="button" disabled={carregando||!limiteOk} onClick={()=>void salvarLimite()}>Salvar</Button>
      {avisoLimite&&<p role="status">{avisoLimite}</p>}
    </div>}
    {vista?.estado!=='vinculado'&&<div className="space-y-2 rounded-lg border p-3">
      <Button type="button" disabled={carregando} onClick={()=>void ligar()}>Ligar assistente neste grupo</Button>
      <p className="text-xs text-muted-foreground">Autoriza sem prazo, vincula e ativa o assistente com a conta desta empresa. Na primeira vez, libera Certidões, Agenda, Processos e Finanças para a pessoa do grupo; você pode desligar cada um abaixo. As notificações proativas deste assistente são desligadas, porque bloqueiam as respostas.</p>
    </div>}
    {avisoLigar&&<p role="status">{avisoLigar}</p>}
    {vista&&<Badge>{estados[vista.estado]}</Badge>}
    {vista?.expiraEm&&<p>{semPrazo(vista.expiraEm)?'Autorização sem prazo, até você revogar.':`Autorização até ${formatarDataHora(vista.expiraEm)}.`}</p>}
    {vista&&<p>Atividade: {vista.atividadeEm?formatarDataHora(vista.atividadeEm):'não observada'}. Entrega confirmada: {vista.entregaEm?formatarDataHora(vista.entregaEm):'não observada'}.</p>}
    {vista&&!vista.assistenteConfigurado&&<p>Para vincular, salve a configuração ativa para Oportunidades, sem ações proativas, na Central de Assistentes.</p>}
    <p className="text-xs text-muted-foreground">O assistente procura oportunidades e, se você liberar abaixo, consulta os dados da empresa. Com a IA ligada, os dados liberados são enviados a ela para montar a resposta; Processos também permite incluir no funil, e Agenda, criar tarefas e compromissos, sempre com confirmação na conversa. Não altera a conexão do WhatsApp nem a Consultora. Vínculo não confirma entrega.</p>
    <div className="space-y-2 rounded-lg border p-3">
      <strong>Dados da empresa no WhatsApp</strong>
      <p className="text-xs text-muted-foreground">Vale só para a pessoa autorizada neste grupo. As respostas aparecem na conversa do WhatsApp.</p>
      {!dados?<Button variante="contorno" type="button" disabled={carregando} onClick={()=>void mudarDados()}>Ver liberações</Button>
        :dados.map(d=><label key={d.assunto} className="flex items-center justify-between gap-3">
          <span>{assuntos[d.assunto]??d.assunto}{!d.disponivel&&<span className="text-xs text-muted-foreground"> (fora do plano ou do papel da pessoa)</span>}</span>
          <input type="checkbox" role="switch" checked={d.autorizado} disabled={carregando||(!d.disponivel&&!d.autorizado)}
            onChange={e=>void mudarDados(d.assunto,e.target.checked)}/>
        </label>)}
      {avisoDados&&<p role="status">{avisoDados}</p>}
    </div>
    {erro&&<Aviso>Não foi possível confirmar o piloto para esta organização.</Aviso>}
    <div className="flex flex-wrap gap-2">
      <Button variante="contorno" disabled={carregando} type="button" onClick={()=>void fazer('status')}>Consultar piloto</Button>
      {acao&&<Button variante="contorno" disabled={carregando||(acao[0]==='vincular'&&!vista?.assistenteConfigurado)}
        type="button" onClick={()=>void fazer(acao[0])}>{acao[1]}</Button>}
      {acao?.[0]==='autorizar'&&<Button variante="contorno" disabled={carregando} type="button"
        onClick={()=>void fazer('autorizar_continuo')}>Autorizar sem prazo</Button>}
      {revogavel&&!confirmar&&<Button variante="contorno" disabled={carregando} type="button" onClick={()=>setConfirmar(true)}>Revogar piloto</Button>}
      {confirmar&&<>
        <p className="w-full" role="status">A revogação é só da Central neste grupo. Não desconecta o WhatsApp nem remove o grupo.</p>
        <Button variante="contorno" type="button" onClick={()=>setConfirmar(false)}>Cancelar</Button>
        <Button variante="contorno" type="button" onClick={()=>void fazer('revogar')}>Confirmar revogação</Button>
      </>}
    </div>
  </div>
}

