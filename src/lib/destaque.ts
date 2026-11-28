import { normalizar } from '@/lib/portais'

// Mesmas regras da busca (server/turso-regras.js): palavras vazias fora, raiz simples e comparação por prefixo.
const VAZIAS = new Set('a o e de da do das dos em no na nos nas um uma uns umas para por com sem ao aos as os que se ou the of'.split(' '))
function raiz(p: string) {
  if (p.length <= 4 || /^\d/.test(p)) return p
  for (const [fim, novo] of [['coes', 'c'], ['cao', 'c'], ['oes', ''], ['aes', ''], ['ais', ''], ['eis', 'e'], ['res', 'r'], ['zes', 'z'], ['ses', 's'], ['ns', 'm'], ['s', '']]) {
    if (p.endsWith(fim) && p.length - fim.length + novo.length >= 4) return p.slice(0, p.length - fim.length) + novo
  }
  return p
}

/** Raízes das palavras pesquisadas ("notebook; computador" = as duas). */
export function raizesBusca(busca: string | undefined | null): string[] {
  const palavras = normalizar(String(busca ?? '')).match(/[a-z0-9]+/g) ?? []
  return [...new Set(palavras.filter(p => !VAZIAS.has(p) && (p.length > 1 || /\d/.test(p))).map(raiz))]
}

/** Divide o texto em trechos, marcando as palavras que começam por alguma raiz pesquisada (sem diferenciar acento ou caixa). */
export function trechosDestaque(texto: string, raizes: string[]): { texto: string; destaque: boolean }[] {
  if (!texto || !raizes.length) return [{ texto, destaque: false }]
  const saida: { texto: string; destaque: boolean }[] = []
  for (const parte of texto.split(/([\p{L}\p{N}]+)/u)) {
    if (!parte) continue
    const n = normalizar(parte)
    const destaque = /[a-z0-9]/.test(n) && raizes.some(r => n.startsWith(r))
    const ultimo = saida[saida.length - 1]
    if (ultimo && ultimo.destaque === destaque) ultimo.texto += parte
    else saida.push({ texto: parte, destaque })
  }
  return saida
}
