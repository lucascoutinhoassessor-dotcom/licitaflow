const iso = d => d.toISOString().slice(0, 10)
const soma = (d, dias) => { const n = new Date(d); n.setUTCDate(n.getUTCDate() + dias); return n }
const brasilia = 'America/Sao_Paulo'
const norm = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
const informatica = /^(?:(?:produtos|equipamentos|suprimentos|materiais) de )?informatica$/
/** Palavras-chave da empresa num termo só. A base recusa mais de 300 letras: entram, na ordem, as que couberem. */
export function termoDasPalavras(palavras, limite = 300) {
  let termo = ''
  for (const p of palavras) {
    const novo = termo ? termo + '; ' + p : p
    if (novo.length <= limite) termo = novo
  }
  return termo
}
/** Uma segunda chance para falha passageira da base. Filtro recusado, cota e busca demorada não se repetem. */
export async function comNovaTentativa(buscar, { sinal, repetir = () => true, limite = 12_000, pausa = 400, agora = Date.now } = {}) {
  const inicio = agora()
  try { return await buscar() } catch (e) {
    if (sinal?.aborted || !repetir(e) || agora() - inicio > limite) throw e
    await new Promise((r) => setTimeout(r, pausa))
    return buscar()
  }
}
export function filtrosCatalogo(f, agora = new Date()) {
  // A tela usa as fronteiras dos dias de Brasília para abertura / fim de propostas.
  const hoje = new Date(agora.toLocaleDateString('sv-SE', { timeZone: brasilia }) + 'T12:00:00Z')
  const dow = hoje.getUTCDay() || 7
  const segunda = soma(hoje, 8 - dow)
  const primeiro = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() + 1, 1, 12))
  const intervalos = [[hoje,hoje],[soma(hoje,1),soma(hoje,1)],[segunda,soma(segunda,6)],
    [primeiro,new Date(Date.UTC(hoje.getUTCFullYear(),hoje.getUTCMonth()+2,0,12))],[hoje,soma(hoje,7-dow)]]
  const [de,ate] = f.de && f.ate ? [new Date(f.de+'T12:00:00Z'), new Date(f.ate+'T12:00:00Z')] : intervalos[f.dia] || []
  return {
    situacao:'abertas', busca:f.categoria==='informatica'||informatica.test(norm(f.termo)) ? 'informatica; computador; notebook; monitor; mouse; teclado; periferico; impressora' : f.termo || '',
    uf:f.uf || '', ufs:f.uf ? [f.uf] : [], modalidades:f.modalidade ? [String(f.modalidade)] : [], portais:f.portal ? [f.portal] : [],
    minimo:f.min == null ? '' : String(f.min), maximo:f.max == null ? '' : String(f.max), aberturaDe:de ? iso(de) : '', aberturaAte:ate ? iso(ate) : '',
  }
}
const utcBrasilia = valor => {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(valor)) return null
  const n = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(valor) ? valor : valor + '-03:00')
  return Number.isFinite(n) ? new Date(n).toISOString() : null
}
function item(c) {
  return {controle:c.numeroControlePNCP, objeto:c.objetoCompra, orgao:c.orgaoEntidade?.razaoSocial,
    uf:c.unidadeOrgao?.ufSigla, municipio:c.unidadeOrgao?.municipioNome, esfera:c.orgaoEntidade?.esferaId,
    abertura:utcBrasilia(c.dataAberturaProposta), encerramento:utcBrasilia(c.dataEncerramentoProposta),
    numero:c.numeroCompra, modalidade:c.modalidadeNome, valor:c.valorTotalEstimado}
}
const maxPaginas = 3
const FOLGA = 48 * 3600_000 // abaixo disso quase não há tempo de montar a proposta
const valido = x => x && Array.isArray(x.data) && Number.isSafeInteger(x.totalPaginas) && Number.isSafeInteger(x.totalRegistros)
// Sem período pedido, a base vem na ordem de encerramento e os primeiros podem fechar em minutos.
// O total não muda; só a ordem do que é mostrado. "Hoje" ou "esta semana" seguem a ordem original.
export async function consultarOportunidadesWhatsApp(f, lerPagina, agora = new Date()) {
  const r = await consultarBase(f, lerPagina, agora)
  if (f.dia != null || f.de || !r.lista.length) return r
  const folgado = x => Date.parse(x.encerramento) - agora.getTime() >= FOLGA
  if (r.lista.slice(0, 3).every(folgado)) return r
  let bons = r.lista.filter(folgado)
  if (bons.length < 3 && r.total > r.lista.length || f.esfera || f.municipio) {
    try {
      const de = iso(soma(new Date(agora.toLocaleDateString('sv-SE', { timeZone: brasilia }) + 'T12:00:00Z'), 3))
      const mais = await consultarBase(f, lerPagina, agora, de)
      const vistos = new Set(bons.map(x => x.controle))
      bons = [...bons, ...mais.lista.filter(x => folgado(x) && !vistos.has(x.controle))]
    } catch { /* a primeira consulta já responde; a melhora da ordem é opcional */ }
  }
  if (!bons.length) return r
  const usados = new Set(bons.map(x => x.controle))
  const lista = [...bons, ...r.lista.filter(x => !usados.has(x.controle))]
  return { ...r, lista, total: Math.max(r.total, lista.length), priorizouPrazo: true }
}
async function consultarBase(f, lerPagina, agora, aberturaDe) {
  const filtros = { ...filtrosCatalogo(f, agora), ...(aberturaDe ? { aberturaDe } : {}) }
  const extra = f.esfera || f.municipio
  const lista = []
  const vistos = new Set()
  let resultado, parcial = false, paginas = 0
  for (let pg = 1; pg <= (extra ? maxPaginas : 1); pg++) {
    const r = await lerPagina(filtros, pg)
    if (!valido(r)) throw Error('catalogo_resposta_invalida')
    resultado ??= r
    paginas = pg
    for (const c of r.data) {
      const x = item(c)
      if (!x.controle || vistos.has(x.controle)) continue
      vistos.add(x.controle)
      if ((f.municipio && !x.municipio) || (f.esfera && !x.esfera)) parcial = true
      if ((!f.municipio || norm(x.municipio) === norm(f.municipio)) && (!f.esfera || x.esfera === f.esfera)) lista.push(x)
    }
    if (pg >= r.totalPaginas || lista.length >= 3) break
  }
  const limitada = !!resultado.totalLimitado || resultado.catalogo?.carga_inicial_concluida === false
  parcial ||= limitada || !!(extra && paginas < resultado.totalPaginas)
  return {lista, total:extra ? lista.length : resultado.totalRegistros, parcial, totalLimitado:!!resultado.totalLimitado,
    hoje:agora.toLocaleDateString('sv-SE',{timeZone:brasilia}), data_alvo:filtros.aberturaDe || null,
    data_fim:filtros.aberturaAte !== filtros.aberturaDe ? filtros.aberturaAte || null : null, catalogo:true,
    referencia:resultado.catalogo?.ultima_coleta_em ?? null}
}
