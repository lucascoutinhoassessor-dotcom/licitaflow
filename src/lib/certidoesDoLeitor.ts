import { CERTIDOES_DE_REFERENCIA } from './conferenciaCertidoes'
import type { DocumentoLido, ResultadoLeitor } from './leitor'

export type ExigenciaHabilitacao = ResultadoLeitor['habilitacao'][number]
const normalizar = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const SINAIS_DA_FONTE = [
  /\bcnd federal\b|\breceita federal\b.*\bpgfn\b|\bregularidade fiscal\b.*\bfazenda nacional\b|\bcertidao conjunta\b.*\btributos federais\b.*\bdivida ativa da uniao\b/,
  /\b(?:crf fgts|fgts crf)\b|\b(?:certificado|prova) de regularidade\b.*\bfgts\b|\bregularidade\b.*\bfundo de garantia\b/,
  /\bcndt\b|\bcertidao\b.*\bdebitos trabalhistas?\b|\bjustica do trabalho\b.*\bcertidao negativa\b/,
  /\bcnd estadual\b|\bcertidao\b.*\btributos estaduais\b|\bregularidade\b.*\bfazenda estadual\b/,
  /\bcnd municipal\b|\bcertidao\b.*\btributos municipais\b|\bregularidade\b.*\bfazenda municipal\b/,
  /\bcertidao\b.*\bfalencia\b/,
] as const

/** Só sugere a busca de um tipo reconhecido, nunca conclui atendimento ou obrigatoriedade. */
export function certidaoDaExigencia(h: ExigenciaHabilitacao, docs: readonly DocumentoLido[]) {
  if (!['fiscal_trabalhista', 'economico_financeira'].includes(h.categoria)) return null
  const indice = CERTIDOES_DE_REFERENCIA.findIndex(c => [c.nome, ...c.aliases].some(n => normalizar(n) === normalizar(h.exigencia)))
  // Conservador: não dividir resumos compostos nem escolher entre tipos concorrentes.
  if (indice < 0 || (indice === 5) !== (h.categoria === 'economico_financeira')) return null
  const nome = CERTIDOES_DE_REFERENCIA[indice].nome
  const fonte = docs.find(d => d.id && d.id === h.trecho.documento && d.lido && !d.escaneado)
  const sinais = SINAIS_DA_FONTE.map(p => p.test(normalizar(h.trecho.texto)))
  return { nome, comparavel: h.trecho.conferido === true && !!fonte && sinais[indice] && sinais.filter(Boolean).length === 1 }
}
