// Cursor regional independente. Só o coletor existente chama este piloto (default OFF).
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' '))
export const REGIONAL_INTERVALO = 4 * 60_000
const MAX_UFS = 4
const MODS = [8, 6] // dispensa primeiro, depois pregão em cada UF configurada
const MAX_PAGINA = 10_000 // defesa contra cursor/total malformado; o limite não indica cobertura

export function alvoRegional(config, estado, data, agora, vezNacional) {
  const chaves = String(config ?? '').trim().split(',').map(s=>s.trim().toUpperCase()).filter(Boolean)
  const ufs = [...new Set(chaves)]
  if (!ufs.length || ufs.length > MAX_UFS || ufs.some(uf=>!UFS.has(uf))) return null
  let meta
  try { meta = JSON.parse(estado['publicacoes-regionais-meta'] ?? '{}') ?? {} } catch { meta = {} }
  if (/^\d{8}$/.test(data) === false || Date.parse(meta.proxima ?? '') > +agora || meta.vezNacional === vezNacional) return null
  const alvos = ufs.flatMap(uf=>MODS.map(modalidade=>({uf,modalidade})))
  const salvo = Number(meta.vez ?? 0)
  const vez = Number.isSafeInteger(salvo) && salvo >= 0 ? salvo % alvos.length : 0
  const alvo = alvos[vez]
  const chave = 'publicacoes-regionais-' + alvo.uf + '-' + alvo.modalidade
  const [dia, p, r] = String(estado[chave] ?? '').split(':')
  const n = Number(p), rep = Number(r)
  const pagina = dia === data && Number.isSafeInteger(n) && n >= 1 && n <= MAX_PAGINA ? n : 1
  const repeticoes = dia === data && Number.isInteger(rep) && rep >= 0 && rep <= 2 ? rep : 0
  return { ...alvo, chave, pagina, repeticoes, vezSeguinte:(vez + 1) % alvos.length }
}

export function cursorRegionalSeguinte(alvo, data, total, lidas) {
  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_PAGINA)
    throw new Error('PNCP retornou total regional inválido')
  if (total === 0 || alvo.pagina > total) {
    if (lidas) throw new Error('PNCP retornou página regional inconsistente')
    return { valor:data+':1:0', cauda:false }
  }
  if (!lidas) throw new Error('PNCP retornou página regional vazia antes de confirmar o recorte')
  if (alvo.pagina < total) return { valor:data+':'+(alvo.pagina+1)+':0', cauda:false }
  // Reconsulta a borda; a cada terceira passagem, sobrepõe uma página anterior,
  // tolerando deslocamento parcial do índice da origem sem reiniciar a janela.
  if (alvo.pagina > 1 && alvo.repeticoes === 2) return { valor:data+':'+(alvo.pagina-1)+':0', cauda:true }
  return { valor:data+':'+alvo.pagina+':'+((alvo.repeticoes+1)%3), cauda:true }
}
