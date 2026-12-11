/** Recorte civil de Brasília, comum ao cartão e à ficha. Trata 29/02 sem avançar para março. */
export function periodoRecenteEmpresa(anos = 1, agora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(agora)
  const obter = (k: Intl.DateTimeFormatPartTypes) => Number(partes.find(p=>p.type===k)?.value)
  const [ano,mes,dia] = [obter('year'),obter('month'),obter('day')]
  const anterior = ano - anos
  const ultimo = new Date(Date.UTC(anterior,mes,0)).getUTCDate()
  const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`
  return {de:iso(anterior,mes,Math.min(dia,ultimo)),ate:iso(ano,mes,dia)}
}
