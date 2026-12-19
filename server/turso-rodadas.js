// Sete janelas auditáveis (de 3 em 3 h, de 1h a 22h; a de 1h é a primeira do dia em Brasília), alimentadas por consultas bem-sucedidas do coletor automático.
// Não tem agendador próprio: não duplica chamadas e nunca altera os cursores do PNCP.
export const HORAS_RODADAS = [1, 7, 10, 13, 16, 19, 22]
export const CHAVE_RODADAS = 'rodadas_programadas_v1'
const MINUTOS_JANELA = 60
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

function calendario(agora) {
  const p = Object.fromEntries(fmt.formatToParts(agora).map(x => [x.type, x.value]))
  return { dia: p.year + p.month + p.day, minuto: Number(p.hour) * 60 + Number(p.minute) }
}

function ler(valor, dia) {
  try {
    const x = JSON.parse(valor)
    if (x?.dia === dia && x.rodadas && typeof x.rodadas === 'object' && !Array.isArray(x.rodadas)) return x
  } catch { /* item inexistente ou de outro dia */ }
  return { dia, rodadas: {} }
}

function cobertas(lista, modalidades) {
  return modalidades.filter(m => Array.isArray(lista) && lista.includes(m))
}

// Registra só modalidade que realmente chegou ao fim da lista de atualizações do dia.
// Uma página vazia aceita pela API vale como consulta válida, não como edital novo.
export function registrarRodadaProgramada(valor, agora, feitos, modalidades, concluidaEm = new Date()) {
  const { dia, minuto } = calendario(agora)
  const hora = HORAS_RODADAS.find(h => minuto >= h * 60 && minuto < h * 60 + MINUTOS_JANELA)
  if (hora == null) return null
  const x = ler(valor, dia)
  const anterior = x.rodadas[hora]
  const conhecidas = cobertas(anterior?.modalidades, modalidades)
  if (anterior?.concluidaEm) return null
  const novas = feitos.filter(f => f.etapa === 'atualizacao' && !f.erro && f.dia === dia && f.fimDaLista === true).map(f => f.modalidade)
  const modalidadesConferidas = cobertas([...conhecidas, ...novas], modalidades)
  if (modalidadesConferidas.length <= conhecidas.length) return null
  x.rodadas[hora] = {
    modalidades: modalidadesConferidas,
    iniciadaEm: anterior?.iniciadaEm ?? agora.toISOString(),
    concluidaEm: modalidadesConferidas.length === modalidades.length ? concluidaEm.toISOString() : null,
  }
  return JSON.stringify(x)
}

export function situacaoRodadasProgramadas(valor, agora, modalidades) {
  const { dia, minuto } = calendario(agora)
  const x = ler(valor, dia)
  return HORAS_RODADAS.map(hora => {
    const r = x.rodadas[hora]
    const consultadas = cobertas(r?.modalidades, modalidades).length
    const concluida = consultadas === modalidades.length && !!r?.concluidaEm
    const estado = concluida ? 'concluida' : minuto < hora * 60 ? 'prevista' :
      minuto < hora * 60 + MINUTOS_JANELA ? (consultadas ? 'em_andamento' : 'aguardando') :
        (consultadas ? 'parcial' : 'nao_confirmada')
    return { hora, estado, consultadas, total: modalidades.length, concluidaEm: concluida ? r.concluidaEm : null }
  })
}
