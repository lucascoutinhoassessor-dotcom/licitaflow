// Endpoints públicos usados pelo portal oficial, sem sessão ou credenciais.
export const PORTAL_RECEITA = 'https://www25.receita.fazenda.gov.br/sle-sociedade/'
export const FEED_RECEITA = PORTAL_RECEITA + 'api/portal'
const falha = () => { throw new Error('Formato do catálogo da Receita Federal não reconhecido; catálogo anterior preservado') }
const veiculo = tipo => /^(VE[IÍ]CULO|AUTOM[OÓ]VEL|CAMINH[AÃ]O|MOTOCICLETA)/i.test(tipo)

export async function anunciosReceita(bytes, { ler, somenteVeiculos = false }) {
  const portal = JSON.parse(new TextDecoder().decode(bytes))
  if (!Array.isArray(portal.situacoes) || !Array.isArray(portal.editais)) falha()
  const editais = new Map()
  for (const grupo of portal.situacoes) {
    if (!Array.isArray(grupo.lista)) falha()
    for (const e of grupo.lista) editais.set(e.edle, e)
  }
  for (const e of portal.editais) editais.set(e.edle, e)
  if (editais.size > 100) throw new Error('Catálogo da Receita acima do limite de 100 leilões por coleta')
  const anuncios = []
  for (const [id] of editais) {
    if (!/^\d{1,8}\/\d{1,8}\/\d{4}$/.test(id)) falha()
    const e = JSON.parse(new TextDecoder().decode(await ler(PORTAL_RECEITA + 'api/edital/' + id)))
    if (!Array.isArray(e.listaLotes) || e.edle !== id) falha()
    for (const l of e.listaLotes) {
      if (!Number.isInteger(l.loleNrSq) || !Number.isInteger(l.nrAtribuido) || typeof l.tipo !== 'string') falha()
      if (somenteVeiculos && !veiculo(l.tipo)) continue
      const valor = l.valorMinimo == null ? null : Number(l.valorMinimo)
      if (valor !== null && (!Number.isFinite(valor) || valor < 0)) falha()
      const avaliacao = Number(l.valorAvaliacao) > 0 && Number.isFinite(Number(l.valorAvaliacao)) ? Number(l.valorAvaliacao) : null
      anuncios.push({ chave: `${id}/${l.loleNrSq}`, titulo: `${l.tipo} · Lote ${l.nrAtribuido}`,
        descricao: `Receita Federal · Edital ${e.edital}. ${l.permitePF ? 'Pessoa física e jurídica' : 'Pessoa jurídica'}. Propostas até ${e.dataFimPropostas ?? 'prazo no edital'}. Lances: ${e.dataAberturaLances ?? 'consulte o edital'}. Confira bens, condições e localização no portal oficial.`,
        uf: null, cidade: e.cidade ?? '', valor, avaliacao,
        tipo: l.tipo, url: PORTAL_RECEITA + `portal/edital/${id}/lote/${l.loleNrSq}`,
        modalidade: 'Leilão', data_fonte: null, financiamento: null, desconto: avaliacao && valor !== null && valor < avaliacao ? Math.round((1 - valor / avaliacao) * 10000) / 100 : null })
    }
  }
  return anuncios
}
