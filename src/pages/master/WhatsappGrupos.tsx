import { AcompanhamentoCentralGrupos } from './AcompanhamentoCentralGrupos'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { mensagemErro } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/format'
import { ehFaltaNoBanco } from '@/lib/faltaBanco'
import { Consultora } from './Consultora'
import { Aviso, Badge, Button, CabecalhoPagina, Campo, Card, Carregando, Input, InputSenha, Modal, Select, Textarea } from '@/components/ui'
import {
  celularLegivel, conectarWhatsapp, desconectarWhatsapp, lerConfigWhatsapp, lerPainelWhatsapp, mandarParaTodos, operarGrupo, salvarConfigWhatsapp,
  statusWhatsapp, testarWhatsappGrupos, type Conexao, type ConfigWhatsapp, type EmpresaWhatsapp, type OperacaoGrupo, type StatusGrupo,
} from '@/lib/whatsappGrupos'

type Cor = 'verde' | 'vermelho' | 'amarelo' | 'neutro' | 'azul'
const STATUS: Record<StatusGrupo | 'sem', [string, Cor]> = {
  sem: ['Sem grupo', 'neutro'], pendente: ['Na fila', 'azul'], criado: ['Grupo cadastrado', 'verde'], erro: ['Erro', 'vermelho'], pausado: ['Pausado', 'amarelo'], removido: ['Removido', 'neutro'],
}
const ENVIO: Record<string, [string, Cor]> = {
  pendente: ['Na fila', 'azul'], enviando: ['Enviando', 'azul'], enviada: ['Enviada', 'verde'], erro: ['Falhou', 'vermelho'], cancelada: ['Cancelada', 'neutro'],
}
const ORIGEM: Record<string, string> = { engajamento: 'IA de engajamento', master: 'Master', boas_vindas: 'Boas-vindas', teste: 'Teste' }
type Filtro = 'todas' | 'sem' | StatusGrupo

/** Master → WhatsApp e grupos: número conectado por QR Code (Evolution na Oracle), um grupo por empresa e envio da IA de engajamento. */
export default function WhatsappGrupos() {
  const qc = useQueryClient()
  const config = useQuery({ queryKey: ['master-wpp-config'], queryFn: lerConfigWhatsapp, refetchInterval: 30_000 })
  const painel = useQuery({ queryKey: ['master-wpp-painel'], queryFn: lerPainelWhatsapp, refetchInterval: 30_000 })
  const recarregar = useCallback(async () => { await Promise.all([qc.invalidateQueries({ queryKey: ['master-wpp-config'] }), qc.invalidateQueries({ queryKey: ['master-wpp-painel'] })]) }, [qc])

  const acompanhamento = <AcompanhamentoCentralGrupos consultando={painel.isPending} grupos={painel.isError ? undefined : painel.data?.empresas?.map(({ org, empresa, nome_grupo, status }) => ({ org, empresa, nome_grupo, status }))} />

  if (config.isLoading) return <Carregando />
  if (config.isError || !config.data) {
    return <>
      <CabecalhoPagina titulo="WhatsApp e grupos" />
      {acompanhamento}
      <Aviso>{ehFaltaNoBanco(config.error) || !config.data ? 'Falta aplicar no banco a migração 20261223120000_whatsapp_grupos_plataforma.sql.' : mensagemErro(config.error)}</Aviso>
    </>
  }
  const c = config.data
  return <>
    <CabecalhoPagina titulo="WhatsApp e grupos"
      descricao="Um número de WhatsApp conectado por QR Code cria um grupo para cada empresa cliente, com as pessoas da empresa e você como administrador. A IA de engajamento manda as mensagens também nesses grupos." />
    {acompanhamento}
    <Aviso tipo="info">Esta conexão não é a API oficial da Meta. Use um chip só para isso (nunca o seu número pessoal) e mantenha poucos grupos novos por hora: criar muitos grupos de uma vez pode fazer a Meta bloquear o número.</Aviso>
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <Servidor key={c.url} config={c} aoSalvar={recarregar} />
      <Regras config={c} aoSalvar={recarregar} />
    </div>
    {painel.data && <Consultora empresas={painel.data.empresas} online={c.ativo && !!c.numero_conectado} />}
    <ParaTodos ativo={c.ativo} grupos={painel.data?.empresas.filter(e => e.status === 'criado').length ?? 0} aoEnviar={recarregar} />
    {painel.isError && <div className="mt-4"><Aviso>{mensagemErro(painel.error)}</Aviso></div>}
    {painel.data && <>
      <div className="mt-6 flex flex-wrap gap-2 text-sm">
        <Badge cor="azul">{painel.data.fila} na fila</Badge>
        <Badge cor="verde">{painel.data.enviadas_7d} enviadas em 7 dias</Badge>
        <Badge cor={painel.data.erros_7d ? 'vermelho' : 'neutro'}>{painel.data.erros_7d} falhas em 7 dias</Badge>
      </div>
      <Empresas empresas={painel.data.empresas} conectado={!!c.numero_conectado} aoMudar={recarregar} />
      <Historico envios={painel.data.envios} />
    </>}
  </>
}

const textoRespostas = {
  ligada: 'Respostas do assistente: ligadas, direto por este servidor.',
  pc: 'Respostas do assistente: dependem do computador ligado, com a ponte do Docker.',
  outra: 'As mensagens deste número já vão para outro sistema. Nada foi alterado.',
  falha: 'Não consegui ligar as respostas do assistente. Clique em “Atualizar status” para tentar de novo.',
}

function Servidor({ config, aoSalvar }: { config: ConfigWhatsapp; aoSalvar: () => void }) {
  const [f, setF] = useState({ url: config.url ?? '', chave: '', instancia: config.instancia })
  const [ocupado, setOcupado] = useState(false)
  const [conexao, setConexao] = useState<Conexao | null>(null)
  const [tel, setTel] = useState('')

  // Com o QR na tela, confere a cada 5 s se o celular já leu.
  const esperandoLeitura = !!conexao?.qr && !conexao.conectado
  useEffect(() => {
    if (!esperandoLeitura) return
    const t = setInterval(() => {
      void statusWhatsapp().then(r => { if (r.conectado) { setConexao(r); aoSalvar(); toast.success('WhatsApp conectado.') } }).catch(() => undefined)
    }, 5000)
    return () => clearInterval(t)
  }, [esperandoLeitura, aoSalvar])

  async function fazer(acao: () => Promise<unknown>, sucesso?: string) {
    setOcupado(true)
    try { await acao(); if (sucesso) toast.success(sucesso); aoSalvar() } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const conectado = conexao ? conexao.conectado : !!config.numero_conectado
  const numero = conexao?.numero ?? config.numero_conectado

  return <Card className="space-y-3 p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="flex-1 font-semibold">Servidor e número conectado</h2>
      <Badge cor={conectado ? 'verde' : 'vermelho'}>{conectado ? `Conectado${numero ? ` · ${celularLegivel(numero)}` : ''}` : 'Desconectado'}</Badge>
    </div>
    <p className="text-xs text-muted-foreground">Cole o endereço e a chave do servidor, salve e clique em Gerar QR Code. No Docker, o endereço do túnel é atualizado automaticamente.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo rotulo="Endereço da Evolution" htmlFor="wpp-url"><Input id="wpp-url" placeholder="https://150-230-1-2.sslip.io" value={f.url} onChange={e => setF({ ...f, url: e.target.value })} /></Campo>
      <Campo rotulo="Chave (AUTHENTICATION_API_KEY)" htmlFor="wpp-chave"><InputSenha id="wpp-chave" autoComplete="off" placeholder={config.tem_chave ? 'Guardada. Preencha só para trocar' : ''} value={f.chave} onChange={e => setF({ ...f, chave: e.target.value })} /></Campo>
      <Campo rotulo="Nome da instância" htmlFor="wpp-inst"><Input id="wpp-inst" value={f.instancia} onChange={e => setF({ ...f, instancia: e.target.value })} /></Campo>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button variante="contorno" carregando={ocupado} onClick={() => void fazer(async () => {
        await salvarConfigWhatsapp({
          ...(f.url !== (config.url ?? '') ? { url: f.url, urlAnterior: config.url } : {}),
          ...(f.instancia !== config.instancia ? { instancia: f.instancia } : {}),
          ...(f.chave ? { chave: f.chave } : {}),
        })
        setF({ ...f, chave: '' })
        setConexao(null)
      }, 'Servidor salvo.')}>Salvar</Button>
      <Button carregando={ocupado} disabled={!config.url || !config.tem_chave} onClick={() => void fazer(async () => setConexao(await conectarWhatsapp()))}>{conectado ? 'Conferir conexão' : 'Gerar QR Code'}</Button>
      <Button variante="contorno" carregando={ocupado} disabled={!config.url || !config.tem_chave} onClick={() => void fazer(async () => setConexao(await statusWhatsapp()))}>Atualizar status</Button>
      {conectado && <Button variante="perigo" carregando={ocupado} onClick={() => { if (confirm('Desconectar o número? O envio para os grupos para até você conectar de novo.')) void fazer(async () => { await desconectarWhatsapp(); setConexao(null) }, 'Número desconectado.') }}>Desconectar</Button>}
    </div>
    {conexao?.situacao === 'reconectado' && <p role="status" className="text-sm">A conexão estava travada e foi refeita agora.</p>}
    {conexao?.situacao === 'ok' && <p role="status" className="text-sm">Conexão testada: o WhatsApp respondeu.</p>}
    {conexao?.respostas && <p role="status" className="text-sm">{textoRespostas[conexao.respostas]}</p>}
    {esperandoLeitura && <div className="flex flex-col items-center gap-2 rounded-xl border p-4 text-center">
      <img src={conexao.qr!} alt="QR Code para conectar o WhatsApp" className="h-56 w-56 rounded bg-white p-2" />
      <p className="text-sm">No celular do chip: WhatsApp → Aparelhos conectados → Conectar um aparelho → leia o código.</p>
      {conexao.codigo && <p className="text-xs text-muted-foreground">Ou use o código de pareamento: <b className="font-mono">{conexao.codigo}</b></p>}
      <p className="text-xs text-muted-foreground">O código vence em poucos segundos. Se vencer, clique em “Gerar QR Code” de novo.</p>
    </div>}
    {config.verificado_em && <p className="text-xs text-muted-foreground">Última conferência em {formatarDataHora(config.verificado_em)}.</p>}
    <div className="flex flex-wrap items-end gap-2 border-t pt-3">
      <Campo rotulo="Testar no celular" htmlFor="wpp-teste"><Input id="wpp-teste" type="tel" placeholder="(11) 91234-5678" value={tel} onChange={e => setTel(e.target.value)} /></Campo>
      <Button variante="contorno" carregando={ocupado} disabled={!tel.trim() || !conectado} onClick={() => void fazer(() => testarWhatsappGrupos(tel), 'Mensagem de teste enviada. Confira o celular.')}>Enviar teste</Button>
    </div>
  </Card>
}

function Regras({ config, aoSalvar }: { config: ConfigWhatsapp; aoSalvar: () => void }) {
  const [f, setF] = useState({ telefone_master: config.telefone_master ? celularLegivel(config.telefone_master) : '', grupos_por_hora: config.grupos_por_hora, nome_grupo: config.nome_grupo, boas_vindas: config.boas_vindas })
  const [ocupado, setOcupado] = useState(false)
  async function salvar(dados: Parameters<typeof salvarConfigWhatsapp>[0], sucesso = 'Configuração salva.') {
    setOcupado(true)
    try { await salvarConfigWhatsapp(dados); toast.success(sucesso); aoSalvar() } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const chave = (k: 'ativo' | 'criar_grupos' | 'incluir_teste' | 'enviar_engajamento', rotulo: string, ajuda: string) =>
    <label className="flex items-start gap-3 rounded-xl border p-3 text-sm">
      <input type="checkbox" role="switch" className="mt-1" checked={config[k]} disabled={ocupado} onChange={e => void salvar({ [k]: e.target.checked })} />
      <span><b className="font-medium">{rotulo}</b><br /><span className="text-xs text-muted-foreground">{ajuda}</span></span>
    </label>
  return <Card className="space-y-3 p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-2"><h2 className="flex-1 font-semibold">Controle</h2><Badge cor={config.ativo ? 'verde' : 'neutro'}>{config.ativo ? 'Ligado' : 'Desligado'}</Badge></div>
    {chave('ativo', 'WhatsApp ligado (chave geral)', 'Desligado, nada é criado nem enviado. As mensagens que entrarem na fila esperam.')}
    {chave('criar_grupos', 'Criar grupos automaticamente', 'Toda empresa ativa com pelo menos um celular cadastrado ganha um grupo. Quem entrar depois na empresa é colocado no grupo.')}
    {chave('incluir_teste', 'Incluir contas em teste grátis', 'Desmarcado, só as empresas com plano pago ganham grupo automático.')}
    {chave('enviar_engajamento', 'Mandar a IA de engajamento nos grupos', 'Cada mensagem da IA de engajamento enviada a uma empresa também vai para o grupo dela.')}
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo rotulo="Seu WhatsApp (administrador dos grupos)" htmlFor="wpp-master"><Input id="wpp-master" type="tel" placeholder="(11) 91234-5678" value={f.telefone_master} onChange={e => setF({ ...f, telefone_master: e.target.value })} /></Campo>
      <Campo rotulo="Grupos novos por hora" htmlFor="wpp-hora" ajuda="De 1 a 20. Até 4 é mais seguro."><Input id="wpp-hora" type="number" min={1} max={20} value={f.grupos_por_hora} onChange={e => setF({ ...f, grupos_por_hora: Number(e.target.value) })} /></Campo>
    </div>
    <Campo rotulo="Nome do grupo" htmlFor="wpp-nome" ajuda="{empresa} vira o nome da empresa. Até 100 caracteres."><Input id="wpp-nome" value={f.nome_grupo} onChange={e => setF({ ...f, nome_grupo: e.target.value })} /></Campo>
    <Campo rotulo="Mensagem de boas-vindas" htmlFor="wpp-boas" ajuda="Enviada quando o grupo é criado. *texto* fica em negrito no WhatsApp."><Textarea id="wpp-boas" rows={3} value={f.boas_vindas} onChange={e => setF({ ...f, boas_vindas: e.target.value })} /></Campo>
    <Button variante="contorno" carregando={ocupado} onClick={() => void salvar(f)}>Salvar</Button>
  </Card>
}

function ParaTodos({ ativo, grupos, aoEnviar }: { ativo: boolean; grupos: number; aoEnviar: () => void }) {
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  async function enviar() {
    if (!confirm(`Mandar esta mensagem para ${grupos} grupo(s)? Ela entra na fila e sai aos poucos.`)) return
    setOcupado(true)
    try { const r = await mandarParaTodos(texto); toast.success(`Na fila para ${r.grupos} grupo(s).`); setTexto(''); aoEnviar() }
    catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  return <Card className="mt-4 space-y-3 p-4 sm:p-5">
    <h2 className="font-semibold">Mensagem para todos os grupos</h2>
    <Textarea rows={3} placeholder="Ex.: *Novidade no LicitaForce* — o Radar agora…" value={texto} onChange={e => setTexto(e.target.value)} maxLength={4000} />
    <Button carregando={ocupado} disabled={!ativo || !grupos || !texto.trim()} onClick={() => void enviar()}>Mandar para {grupos} grupo(s)</Button>
    {!ativo && <p className="text-xs text-muted-foreground">Ligue o WhatsApp para mandar.</p>}
  </Card>
}

function Empresas({ empresas, conectado, aoMudar }: { empresas: EmpresaWhatsapp[]; conectado: boolean; aoMudar: () => Promise<void> }) {
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [busca, setBusca] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [mensagem, setMensagem] = useState<{ empresa: EmpresaWhatsapp; texto: string } | null>(null)
  const bloqueio = useRef(false)
  const [falhaAcao, setFalhaAcao] = useState('')
  const lista = useMemo(() => empresas.filter(e => (filtro === 'todas' || (filtro === 'sem' ? !e.status : e.status === filtro))
    && (!busca.trim() || e.empresa.toLowerCase().includes(busca.trim().toLowerCase()))), [empresas, filtro, busca])

  async function operar(e: EmpresaWhatsapp, op: OperacaoGrupo, texto?: string) {
    if (bloqueio.current) return
    if (op === 'remover' && !window.confirm(`Desvincular o cadastro de ${e.empresa}? O número configurado pode sair do grupo e a criação automática fica suspensa. Isso não apaga o histórico nem exclui o grupo no WhatsApp.`)) return
    if (op === 'criar' && e.status === 'removido' && !window.confirm(`Criar outro grupo para ${e.empresa}? O cadastro será associado ao novo grupo, não ao anterior. Isso não reativa a Central.`)) return
    if (op === 'pausar' && !e.status && !window.confirm(`Bloquear a criação automática de grupo para ${e.empresa}?`)) return
    bloqueio.current = true
    setOcupado(e.org)
    setFalhaAcao('')
    try {
      const r = await operarGrupo(e.org, op, texto)
      if (r?.ok !== true) throw new Error('Sem confirmação')
      const msg: Record<OperacaoGrupo, string> = {
        criar: 'Cadastro de grupo confirmado no WhatsApp atual.',
        sincronizar: 'Sincronização confirmada no WhatsApp atual.',
        testar: 'O WhatsApp atual aceitou o teste. Entrega não confirmada.',
        enviar: 'O WhatsApp atual aceitou a mensagem. Entrega não confirmada.',
        pausar: 'Pausa registrada no WhatsApp atual.',
        retomar: 'Retomada registrada. Confira a situação no cadastro.',
        remover: 'Cadastro desvinculado. O histórico não foi apagado.',
        visual: 'Imagem e descrição aplicadas no grupo.',
      }
      const visual = r as { imagem?: boolean; descricao?: boolean }
      if (op === 'visual' && !(visual.imagem && visual.descricao)) {
        setFalhaAcao(`${!visual.imagem && !visual.descricao ? 'A imagem e a descrição não foram aceitas' : !visual.imagem ? 'A descrição foi aplicada, mas a imagem não foi aceita' : 'A imagem foi aplicada, mas a descrição não foi aceita'} pelo WhatsApp. O grupo continua funcionando.`)
        return
      }
      toast.success(msg[op]); setMensagem(null); await aoMudar()
    } catch {
      setFalhaAcao('Não foi possível confirmar a ação. Confira o cadastro antes de tentar novamente.')
    } finally { bloqueio.current = false; setOcupado(null) }
  }

  const contagem = (f: Filtro) => f === 'todas' ? empresas.length : empresas.filter(e => f === 'sem' ? !e.status : e.status === f).length
  return <Card id="administrar-grupos-whatsapp" className="mt-4 p-4 sm:p-5">
    <p className="mb-3 text-sm text-muted-foreground">Estas ações gerenciam o cadastro e os envios do WhatsApp atual, não a Central. Desvincular não apaga o histórico nem exclui o grupo no WhatsApp.</p>
    {falhaAcao && <p role="alert" className="mb-3 text-sm text-red-400">{falhaAcao}</p>}
    <div className="mb-3 flex flex-wrap items-end gap-2">
      <h2 className="flex-1 font-semibold">Grupos por empresa</h2>
      <Input className="w-full sm:w-56" placeholder="Buscar empresa" value={busca} onChange={e => setBusca(e.target.value)} />
      <Select className="w-full sm:w-48" value={filtro} onChange={e => setFiltro(e.target.value as Filtro)}>
        {(['todas', 'sem', 'criado', 'pendente', 'erro', 'pausado', 'removido'] as Filtro[]).map(f =>
          <option key={f} value={f}>{f === 'todas' ? 'Todas' : STATUS[f][0]} ({contagem(f)})</option>)}
      </Select>
    </div>
    {!conectado && <p className="mb-3 text-xs text-amber-500">Conecte o número para criar grupos e enviar mensagens.</p>}
    <div className="overflow-x-auto">
      <table className="grupos-master w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground"><tr>
          <th className="py-2 pr-3">Empresa</th><th className="py-2 pr-3">Situação</th><th className="py-2 pr-3">Celulares</th><th className="py-2 pr-3">No grupo</th><th className="py-2 pr-3">Última mensagem</th><th className="py-2">Ações</th>
        </tr></thead>
        <tbody>{lista.map(e => {
          const [rot, cor] = STATUS[e.status ?? 'sem']
          const temGrupo = e.status === 'criado' && !!e.grupo
          const b = (op: OperacaoGrupo, rotulo: string, variante: 'contorno' | 'perigo' | 'fantasma' = 'contorno') =>
            <Button tamanho="sm" variante={variante} carregando={ocupado === e.org} disabled={!!ocupado || (op === 'criar' && !conectado)} onClick={() => op === 'enviar' ? setMensagem({ empresa: e, texto: '' }) : void operar(e, op)}>{rotulo}</Button>
          return <tr key={e.org} className="border-t align-top">
            <td className="py-2 pr-3"><p className="font-medium">{e.empresa}</p><p className="text-xs text-muted-foreground">{e.plano}{e.suspensa ? ' · suspensa' : ''}</p>
              {e.convite && <a className="text-xs text-emerald-500 hover:underline" href={e.convite} target="_blank" rel="noreferrer">Link de convite</a>}</td>
            <td className="py-2 pr-3"><Badge cor={cor}>{rot}</Badge>{e.erro && <p className="mt-1 max-w-56 text-xs text-red-400">{e.erro}</p>}</td>
            <td data-campo="Celulares" className="py-2 pr-3">{e.telefones} de {e.pessoas}</td>
            <td data-campo="No grupo" className="py-2 pr-3">{temGrupo ? e.participantes : '—'}</td>
            <td data-campo="Última mensagem" className="py-2 pr-3 text-xs">{e.ultima_mensagem ? formatarDataHora(e.ultima_mensagem) : '—'}</td>
            <td className="py-2"><div className="flex flex-wrap gap-2">
              {!e.grupo && e.status !== 'pausado' && e.status !== 'pendente' && b('criar', 'Criar grupo')}
              {temGrupo && b('enviar', 'Mensagem')}
              {temGrupo && b('testar', 'Testar', 'fantasma')}
              {temGrupo && b('visual', 'Aplicar imagem e descrição', 'fantasma')}
              {temGrupo && b('sincronizar', 'Pôr gente nova', 'fantasma')}
              {e.status === 'pausado' ? b('retomar', 'Retomar') : (e.status && e.status !== 'removido') && b('pausar', 'Pausar', 'fantasma')}
              {!e.status && b('pausar', 'Nunca criar', 'fantasma')}
              {e.status && e.status !== 'removido' && b('remover', 'Desvincular cadastro', 'perigo')}
            </div></td>
          </tr>
        })}</tbody>
      </table>
      {!lista.length && <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma empresa neste filtro.</p>}
    </div>
    <Modal aberto={!!mensagem} aoFechar={() => setMensagem(null)} titulo={`Mensagem no grupo da ${mensagem?.empresa.empresa ?? ''}`}>
      {mensagem && <div className="space-y-3">
        <Textarea rows={5} maxLength={4000} value={mensagem.texto} onChange={e => setMensagem({ ...mensagem, texto: e.target.value })} placeholder="*Título em negrito*&#10;Texto da mensagem" />
        <Button carregando={ocupado === mensagem.empresa.org} disabled={!!ocupado || !mensagem.texto.trim()} onClick={() => void operar(mensagem.empresa, 'enviar', mensagem.texto)}>Enviar agora</Button>
      </div>}
    </Modal>
  </Card>
}

function Historico({ envios }: { envios: { id: string; empresa: string; origem: string; status: string; texto: string; erro: string | null; quando: string }[] }) {
  return <Card className="mt-4 p-4 sm:p-5">
    <h2 className="mb-3 font-semibold">Últimas mensagens</h2>
    {!envios.length && <p className="text-sm text-muted-foreground">Nada enviado ainda.</p>}
    <div className="space-y-2">{envios.map(m => {
      const [rot, cor] = ENVIO[m.status] ?? [m.status, 'neutro']
      return <div key={m.id} className="rounded-xl border p-3 text-sm">
        <div className="mb-1 flex flex-wrap items-center gap-2"><b className="font-medium">{m.empresa}</b><Badge cor={cor}>{rot}</Badge>
          <span className="text-xs text-muted-foreground">{ORIGEM[m.origem] ?? m.origem} · {formatarDataHora(m.quando)}</span></div>
        <p className="whitespace-pre-line text-muted-foreground">{m.texto}</p>
        {m.erro && <p className="mt-1 text-xs text-red-400">{m.erro}</p>}
      </div>
    })}</div>
  </Card>
}
