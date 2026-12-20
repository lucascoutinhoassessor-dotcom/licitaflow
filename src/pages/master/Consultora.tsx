import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { supabase, mensagemErro } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/format'
import { Badge, Button, Campo, Card, Select, Textarea } from '@/components/ui'
import { configurarConsultora, type RegraConsultora, type EmpresaWhatsapp } from '@/lib/whatsappGrupos'

const inicial: RegraConsultora = { ativa: false, humano: false, limite: 20, radar: true, documentos: true, processos: true, rotina: true }
type Config = RegraConsultora & { org_id: string; grupo: string }
type Mensagem = { criado_em: string; pergunta: string; resposta: string | null; estado: string; ia: boolean }
const estados: Record<string,string> = { recebida:'Recebida', pronta:'Aguardando confirmação', enviada:'Enviada', falha:'Falha' }

export function Consultora({empresas, online}: { empresas: EmpresaWhatsapp[]; online: boolean }) {
  const grupos = empresas.filter(e => e.grupo && e.status === 'criado' && !e.suspensa)
  const [id,setId] = useState('')
  const empresa = grupos.find(e => e.org === id) ?? grupos[0]
  const regras = useQuery({queryKey:['regras-consultora'], refetchInterval:30000, queryFn:async()=>{
    const {data,error}=await supabase.from('consultora_grupos').select('*')
    if(error) throw error
    return data as Config[]
  }})
  const regra = (e: EmpresaWhatsapp) => regras.data?.find(c => c.org_id === e.org && c.grupo === e.grupo)
  const pendentes = grupos.filter(e => regra(e)?.humano)
  return <Card className="mt-4 space-y-4 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-semibold"><MessagesSquare className="size-5 text-emerald-400"/>Consultora no grupo</h2>
      <Badge cor={online ? 'verde' : 'amarelo'}>{online ? 'WhatsApp conectado' : 'WhatsApp indisponível'}</Badge>
    </div>
    <p className="text-sm text-muted-foreground">A consultora responde quando alguém começa a mensagem com “IA,” ou “LicitaForce,”. Para pausar e chamar sua equipe, o cliente pode escrever “IA, falar com atendente”.</p>
    {pendentes.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 p-3 text-sm text-amber-300">Aguardando atendimento
      {pendentes.map(e=><Button key={e.org} variante="contorno" tamanho="sm" onClick={()=>setId(e.org)}>{e.empresa}</Button>)}
    </div>}
    {!empresa ? <p className="text-sm">Crie um grupo para configurar as respostas.</p> : regras.isError ? <p role="alert">Não foi possível carregar as configurações da consultora.</p> : regras.data && <>
      <Campo htmlFor="consultora-org" rotulo="Grupo da empresa">
        <Select id="consultora-org" value={empresa.org} onChange={e=>setId(e.target.value)}>
          {grupos.map(e=><option key={e.org} value={e.org}>{e.empresa} · {regra(e)?.humano ? 'Atendimento humano' : regra(e)?.ativa ? 'Ligada' : 'Desligada'}</option>)}
        </Select>
      </Campo>
      <Painel key={empresa.grupo} org={empresa.org} grupo={empresa.grupo!} config={regra(empresa) ?? inicial} atualizar={async()=>{await regras.refetch()}} />
    </>}
    <Link className="inline-flex min-h-11 items-center text-sm font-medium text-emerald-400 underline" to="/master/engajamento">Ajustar horários, tom e frequência dos avisos diários</Link>
  </Card>
}

function Painel({org,grupo,config,atualizar}: {org:string; grupo:string; config:RegraConsultora; atualizar:()=>Promise<void>}) {
  const [ocupado,setOcupado] = useState(false)
  const [pergunta,setPergunta] = useState('Quais pendências merecem atenção hoje?')
  const [previa,setPrevia] = useState('')
  const historico = useQuery({ queryKey:['historico-consultora',org,grupo], refetchInterval:30000, queryFn:async()=>{
    const {data,error}=await supabase.from('consultora_historico').select('pergunta,resposta,ia,estado,criado_em')
      .eq('org_id',org).eq('grupo',grupo).order('criado_em',{ascending:false}).limit(12)
    if(error) throw error
    return data as Mensagem[]
  }})
  async function mudar(dados: Partial<RegraConsultora>, testar=false) {
    setOcupado(true)
    setPrevia('')
    try {
      const r=await configurarConsultora(org,grupo,{...config,...dados},testar ? pergunta.trim() : undefined)
      if(testar) setPrevia((r.ia ? 'IA' : 'Resumo dos dados') + ' · ' + r.texto)
      else {await atualizar();toast.success('Configuração do grupo salva.')}
    } catch(e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const opcao = (campo: Exclude<keyof RegraConsultora,'limite'>, titulo:string, detalhe?:string) =>
    <label className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
      <span className="min-w-0"><span className="font-medium">{titulo}</span>{detalhe && <span className="mt-1 block text-xs text-muted-foreground">{detalhe}</span>}</span>
      <input type="checkbox" role="switch" checked={config[campo]} disabled={ocupado} onChange={e=>void mudar({[campo]:e.target.checked})} />
    </label>
  return <>
    <div className="grid gap-3 md:grid-cols-2">
      {opcao('ativa','Responder neste grupo','Somente participantes cadastrados. As respostas ficam visíveis para o grupo.')}
      {opcao('humano','Atendimento humano','Suspende as respostas da consultora até você desligar esta opção.')}
      {opcao('radar','Radar e oportunidades','Compatibilidade, valores e editais sem análise')}
      {opcao('documentos','Certidões e declarações','Validades e exigências verificadas pelo Leitor')}
      {opcao('processos','Processos e propostas','Pregões, prazos, movimentações e desempenho')}
      {opcao('rotina','Rotina e metas','Plano do dia e uso da plataforma')}
    </div>
    <Campo htmlFor="consultora-limite" rotulo="Respostas por dia neste grupo">
      <Select id="consultora-limite" className="max-w-60" value={config.limite} disabled={ocupado} onChange={e=>void mudar({limite:Number(e.target.value)})}>
        {[5,10,20,40,60].map(n=><option value={n} key={n}>Até {n} respostas</option>)}
      </Select>
    </Campo>
    <details className="rounded-xl border px-3 text-sm">
      <summary className="cursor-pointer py-3 font-medium">Testar sem enviar ao grupo</summary>
      <Textarea value={pergunta} aria-label="Pergunta de prévia" maxLength={1200} onChange={e=>setPergunta(e.target.value)}/>
      <Button className="my-3" variante="contorno" carregando={ocupado} disabled={!pergunta.trim()} onClick={()=>void mudar({},true)}>Gerar prévia</Button>
      {previa && <p className="mb-4 whitespace-pre-line" role="status">{previa}</p>}
    </details>
    <details className="rounded-xl border px-3 text-sm">
      <summary className="cursor-pointer py-3 font-medium">Últimas conversas · retenção de 30 dias</summary>
      {historico.isError ? <p>Histórico indisponível.</p> : !historico.data?.length && <p className="pb-3 text-muted-foreground">Nenhuma conversa registrada.</p>}
      {historico.data?.map(m=><div key={m.criado_em} className="space-y-2 border-t py-3">
        <p className="text-xs text-muted-foreground">{formatarDataHora(m.criado_em)} · {estados[m.estado]}{m.ia ? ' · IA' : ''}</p>
        <p>{m.pergunta}</p><p className="whitespace-pre-line text-muted-foreground">{m.resposta}</p>
      </div>)}
    </details>
  </>
}
