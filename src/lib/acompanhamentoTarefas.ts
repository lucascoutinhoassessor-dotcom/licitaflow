import type { Prazo, Processo, Tarefa } from '@/types/db'

export function acompanhamentoTarefas(processo: Pick<Processo, 'data_abertura' | 'data_limite_proposta'>, tarefas: Tarefa[], prazos: Prazo[], agora = Date.now()) {
  const abertas = tarefas.filter((t) => t.status !== 'concluida')
  const datas = [
    ...abertas.filter((t) => t.vencimento).map((t) => ({ titulo: t.titulo, quando: t.vencimento!, origem: 'Tarefa' })),
    ...prazos.filter((p) => !p.concluido).map((p) => ({ titulo: p.titulo, quando: p.data_hora, origem: 'Prazo' })),
    ...(processo.data_limite_proposta ? [{ titulo: 'Encerramento das propostas', quando: processo.data_limite_proposta, origem: 'Oportunidade' }] : []),
    ...(processo.data_abertura ? [{ titulo: 'Sessão pública', quando: processo.data_abertura, origem: 'Oportunidade' }] : []),
  ].filter((d) => Number.isFinite(Date.parse(d.quando))).sort((a, b) => Date.parse(a.quando) - Date.parse(b.quando))
  return { abertas: abertas.length, concluidas: tarefas.length - abertas.length, semPrazo: abertas.filter((t) => !t.vencimento).length,
    atrasadas: datas.filter((d) => Date.parse(d.quando) < agora), proximas: datas.filter((d) => Date.parse(d.quando) >= agora && Date.parse(d.quando) <= agora + 86400000), datas }
}
