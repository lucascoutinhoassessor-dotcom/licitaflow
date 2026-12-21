// Uma linha de estado por coletor, sem objetos, credenciais ou conteúdo de clientes.
const campos = ['consultados', 'inseridos', 'atualizados', 'ignorados', 'duplicados', 'invalidos']
export function registrarLeitura(anterior, feitos, em, requisicoes) {
  const dia = new Date(Date.parse(em) - 10800000).toISOString().slice(0, 10)
  const hoje = anterior?.dia === dia ? anterior.hoje : Object.fromEntries([...campos, 'requisicoes', 'falhas', 'pausas'].map(k => [k, 0]))
  hoje.requisicoes += requisicoes
  const modalidades = { ...anterior?.modalidades }
  let sucesso = anterior?.sucesso ?? null, escrita = anterior?.escrita ?? null
  let ultimaPublicacao = anterior?.ultimaPublicacao ?? null
  const incidentes = [...(anterior?.incidentes ?? [])]
  for (const f of feitos) {
    if (f.erro || f.pausado || f.falhas || f.invalidos) {
      hoje.falhas += f.falhas || f.invalidos || Number(!!f.erro)
      hoje.pausas += Number(!!f.pausado)
      incidentes.unshift({ em, etapa:f.etapa, tipo:f.pausado ? 'Limite da fonte' : f.invalidos ? 'Registro inválido' : 'Falha na coleta' })
    }
    if (!Number.isInteger(f.consultados)) continue
    for (const k of campos) hoje[k] += f[k]
    if (f.gravados) escrita = em
    if (f.publicacao && (!ultimaPublicacao || f.publicacao > ultimaPublicacao)) ultimaPublicacao = f.publicacao
    if (f.etapa !== 'atualizacao' || f.invalidos) continue
    const fim = f.fimDaLista && f.dia === dia.replaceAll('-', '')
    modalidades[f.modalidade] = { pagina:f.pagina, total:f.de, dia:f.dia, em, fim: fim ? em : modalidades[f.modalidade]?.fim ?? null }
    if (fim) sucesso = em
  }
  return { dia, hoje, modalidades, sucesso, escrita, ultimaPublicacao, tentativa:em, incidentes:incidentes.slice(0, 8) }
}

export function novoReparo(periodo, modalidade, permitidas, agora = new Date()) {
  if (!permitidas.includes(modalidade) || typeof periodo !== 'string' || !/^20\d\d(?:-(?:0[1-9]|1[0-2]))?$/.test(periodo)) return null
  const [ano, mes] = periodo.split('-').map(Number)
  const civil = ms => new Date(ms).toISOString().slice(0,10).replaceAll('-','')
  const limite = civil(+agora - 1095 * 86400000 - 10800000)
  const ontem = civil(+agora - 86400000 - 10800000)
  const inicio = civil(Date.UTC(ano, (mes || 1)-1, 1))
  const fim = civil(Date.UTC(ano, mes || 12, 0))
  if (inicio > ontem || fim < limite) return null
  return { periodo, modalidade, inicio:inicio < limite ? limite : inicio, dia:fim > ontem ? ontem : fim, pagina:1,
    criado:agora.toISOString(), paginas:0, gravados:0, falhas:0, estado:'pendente' }
}

// A atualização só entra se o administrador não pausou a tarefa durante a chamada.
export function comandoReparo(antes, depois) {
  return ['update coleta_estado set valor=?, atualizado_em=datetime(\'now\') where chave=\'reparo\' and valor=?', [JSON.stringify(depois), antes]]
}

export function proximoReparo(tarefa, pagina, em) {
  if (!pagina || pagina.invalidos) {
    const falhas = tarefa.falhas + 1
    return { ...tarefa, em, falhas, estado:falhas >= 5 ? 'falha' : 'pendente',
      tentarEm:new Date(Date.parse(em)+Math.max(tarefa.intervalo ?? 1, Math.min(60, 2 ** falhas))*60000).toISOString() }
  }
  const fim = tarefa.pagina >= pagina.de
  const d = tarefa.dia
  const anterior = new Date(Date.UTC(+d.slice(0,4),+d.slice(4,6)-1,+d.slice(6,8)-1)).toISOString().slice(0,10).replaceAll('-','')
  return { ...tarefa, em, falhas:0, tentarEm:new Date(Date.parse(em)+(tarefa.intervalo ?? 1)*60000).toISOString(), estado:fim && d === tarefa.inicio ? 'concluido' : 'pendente',
    pagina:fim ? 1 : tarefa.pagina+1, dia:fim && d !== tarefa.inicio ? anterior : d,
    paginas:tarefa.paginas+1, gravados:tarefa.gravados+pagina.gravados }
}
