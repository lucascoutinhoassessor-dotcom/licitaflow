import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button, Card, Input, Select } from '@/components/ui'
import { mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { dentroDaFaixa, FAIXAS, FUSOS, lerMinhaRotina, MOMENTOS, salvarMinhaRotina, type MinhaRotina, type Preferencias } from '@/lib/rotinaPessoal'

/** Configurações → horários da rotina pessoal (cada pessoa liga, desliga e escolhe o fuso e os horários). */
export default function RotinaPessoal() {
  const { org } = useOrg()
  const q = useQuery({ queryKey: ['minha-rotina', org?.id], retry: 1, queryFn: () => lerMinhaRotina(org?.id) })
  if (q.isLoading) return null
  if (q.isError) return <Card className="mt-6 p-6"><p role="alert" className="text-sm">Não foi possível carregar a sua rotina. <button className="font-medium text-primary underline" onClick={() => void q.refetch()}>Tentar novamente</button></p></Card>
  return <PainelRotina dados={q.data!} />
}

const PADRAO = { planejamento: '08:00', acompanhamento: '12:00', revisao: '17:00' } as const

export function PainelRotina({ dados }: { dados: MinhaRotina }) {
  const qc = useQueryClient()
  const { org } = useOrg()
  const [p, setP] = useState<Preferencias>(dados)
  const [salvando, setSalvando] = useState(false)
  useEffect(() => { setP(dados) }, [dados])
  const fusos = FUSOS.some((f) => f.id === p.fuso) ? FUSOS : [...FUSOS, { id: p.fuso, nome: p.fuso }]
  const invalido = (['planejamento', 'acompanhamento', 'revisao'] as const).find((c) => !dentroDaFaixa(c, p[c]))
  async function salvar() {
    if (invalido) { toast.error(`O horário de ${MOMENTOS[invalido].toLowerCase()} precisa ficar entre ${FAIXAS[invalido][0]} e ${FAIXAS[invalido][1]}.`); return }
    setSalvando(true)
    try {
      await salvarMinhaRotina(p)
      toast.success('Rotina salva.')
      await qc.invalidateQueries({ queryKey: ['minha-rotina', org?.id] })
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  const hora = (campo: 'planejamento' | 'acompanhamento' | 'revisao', rotulo: string) => <div className="flex items-center gap-2">
    <input type="checkbox" id={`rot-${campo}-on`} className="h-4 w-4 accent-primary" checked={p[campo] !== null} disabled={!p.ativo}
      onChange={(e) => setP({ ...p, [campo]: e.target.checked ? dados[campo] ?? PADRAO[campo] : null })} />
    <label htmlFor={`rot-${campo}`} className="w-40 text-sm">{rotulo}</label>
    <Input id={`rot-${campo}`} type="time" className="w-32" min={FAIXAS[campo][0]} max={FAIXAS[campo][1]} disabled={!p.ativo || p[campo] === null}
      value={p[campo] ?? ''} onChange={(e) => setP({ ...p, [campo]: e.target.value || null })} />
  </div>
  const marca = (campo: 'semana' | 'sexta' | 'mes', rotulo: string) => <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" className="h-4 w-4 accent-primary" checked={p[campo]} disabled={!p.ativo} onChange={(e) => setP({ ...p, [campo]: e.target.checked })} />{rotulo}
  </label>
  const previa = dados.previa.filter((x) => x.mensagem)
  return <Card className="mt-6 p-6">
    <h2 className="font-semibold">Minha rotina de metas</h2>
    <p className="mt-1 text-sm text-muted-foreground">
      Mensagens no sino e no celular com o seu plano, no seu fuso: só com os números reais da sua conta e só com o que falta fazer. Sem pendência, nada chega.
    </p>
    {!dados.liberada && <p className="mt-3 rounded-lg bg-muted/60 p-3 text-sm">A plataforma ainda não ligou a rotina pessoal. Você já pode deixar os horários prontos.</p>}
    <label className="mt-4 flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" className="h-4 w-4 accent-primary" checked={p.ativo} onChange={(e) => setP({ ...p, ativo: e.target.checked })} />
      Receber as mensagens de engajamento
    </label>
    {!p.ativo && <p className="mt-1 text-xs text-muted-foreground">Desligado, você não recebe a rotina pessoal nem as mensagens dos turnos da IA de engajamento.</p>}
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="rot-fuso" className="w-[12.5rem] text-sm">Fuso horário</label>
        <Select id="rot-fuso" className="sm:w-96" value={p.fuso} disabled={!p.ativo} onChange={(e) => setP({ ...p, fuso: e.target.value })}>
          {fusos.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </Select>
      </div>
      {hora('planejamento', 'Planejamento')}
      {hora('acompanhamento', 'Acompanhamento')}
      {hora('revisao', 'Revisão')}
      <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1">
        {marca('semana', 'Planejamento da semana na segunda')}
        {marca('sexta', 'Resumo da semana na sexta')}
        {marca('mes', 'Fechamento no último dia do mês')}
      </div>
    </div>
    <Button className="mt-4" carregando={salvando} onClick={salvar}>Salvar rotina</Button>
    {previa.length > 0 && <div className="mt-5 border-t pt-3">
      <p className="text-sm font-medium">Se fosse agora, você receberia</p>
      <ul className="mt-2 space-y-2 text-sm">{previa.map((x) => <li key={x.momento}>
        <span className="text-xs uppercase text-muted-foreground">{MOMENTOS[x.momento]}</span>
        <p><b>{x.mensagem!.titulo}</b> — {x.mensagem!.texto}</p>
      </li>)}</ul>
    </div>}
  </Card>
}
