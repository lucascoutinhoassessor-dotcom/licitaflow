import { useState } from 'react'
import { Aviso, Badge, Button } from '@/components/ui'
import { fetchComSessao } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/format'

const estados={sem_autorizacao:'Sem autorização',autorizado:'Autorizado, sem vínculo',vinculado:'Vinculado',
  pausado:'Pausado',revogado:'Revogado',expirado:'Autorização expirada',indisponivel:'Indisponível',grupo_indisponivel:'Grupo indisponível'}
type Estado=keyof typeof estados
type Vista={estado:Estado;assistenteConfigurado?:boolean;expiraEm?:string|null;atividadeEm?:string|null;entregaEm?:string|null}
type Operacao='status'|'autorizar'|'autorizar_continuo'|'vincular'|'pausar'|'retomar'|'revogar'

const assuntos={certidoes:'Certidões',agenda:'Agenda',processos:'Processos',projecoes:'Finanças'}
type Dado={assunto:keyof typeof assuntos;autorizado:boolean;disponivel:boolean}

// O banco representa a autorização sem prazo por um vencimento muito distante.
const semPrazo=(expira:string)=>Date.parse(expira)>Date.now()+366*86_400_000

export function PilotoCentralGrupoMaster({ org }: { org:string }) {
  const [vista,setVista]=useState<Vista>()
  const [carregando,setCarregando]=useState(false)
  const [erro,setErro]=useState(false)
  const [confirmar,setConfirmar]=useState(false)
  const [dados,setDados]=useState<Dado[]>()
  const [avisoDados,setAvisoDados]=useState('')
  const chamada=async (operacao:Operacao|'dados',extra:{assunto?:string;autorizado?:boolean}={})=>{
    const r=await fetchComSessao('/api/push',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({acao:'wpp_central_piloto_individual',origem:'master_whatsapp',org,operacao,...extra})})
    if(!r.ok)throw new Error('Piloto indisponível')
    return r.json()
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
  return <div className="mt-3 space-y-2">
    {vista&&<Badge>{estados[vista.estado]}</Badge>}
    {vista?.expiraEm&&<p>{semPrazo(vista.expiraEm)?'Autorização sem prazo, até você revogar.':`Autorização até ${formatarDataHora(vista.expiraEm)}.`}</p>}
    {vista&&<p>Atividade: {vista.atividadeEm?formatarDataHora(vista.atividadeEm):'não observada'}. Entrega confirmada: {vista.entregaEm?formatarDataHora(vista.entregaEm):'não observada'}.</p>}
    {vista&&!vista.assistenteConfigurado&&<p>Para vincular, salve a configuração ativa para Oportunidades, sem ações proativas, na Central de Assistentes.</p>}
    <p className="text-xs text-muted-foreground">O assistente procura oportunidades e, se você liberar abaixo, responde sobre os dados da empresa. Não altera a conexão do WhatsApp nem a Consultora. Vínculo não confirma entrega.</p>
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

