/**
 * Anotações da equipe por oportunidade/processo (tabela oportunidade_anotacoes).
 * O conteúdo é HTML do editor; sempre passa pela limpeza abaixo antes de ir para a tela ou para o banco.
 */

/** Mesma chave na página da oportunidade e no processo criado a partir dela. */
export function chaveAnotacoes({ controle, processoId }: { controle?: string | null; processoId?: string | null }): string | null {
  if (controle && /^\d{14}-\d{1,2}-\d{1,6}\/\d{4}$/.test(controle)) return `pncp:${controle}`
  if (processoId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(processoId)) return `processo:${processoId}`
  return null
}

const BLOCOS = new Set(['P', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'LI', 'HR', 'BR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'DIV'])
const MARCAS = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'DEL', 'CODE', 'MARK', 'A', 'IMG', 'SUB', 'SUP'])
const REMOVER_TUDO = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'svg', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'LINK', 'META', 'BASE', 'TITLE', 'HEAD'])
export const IMAGEM_NOTA_OK = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/

/** Endereço de link aceito (só web e e-mail). */
export function linkSeguro(href: string | null | undefined): string | null {
  const h = String(href ?? '').trim()
  if (/^mailto:[^\s<>"]+$/i.test(h)) return h
  try { const u = new URL(h); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null } catch { return null }
}

/**
 * Deixa só a formatação do editor (títulos, negrito, listas, tarefas, tabela, imagem embutida, links da web).
 * Atributos são todos descartados, menos href/src validados e a marca de tarefa feita.
 */
export function limparHtml(html: string, parser: DOMParser = new DOMParser()): string {
  const doc = parser.parseFromString(`<!doctype html><body>${html}</body>`, 'text/html')
  const limparNo = (no: Node): Node[] => {
    if (no.nodeType === 3) return [doc.createTextNode(no.textContent ?? '')]
    if (no.nodeType !== 1) return []
    const el = no as Element
    const tag = el.tagName.toUpperCase()
    if (REMOVER_TUDO.has(el.tagName) || REMOVER_TUDO.has(tag)) return []
    const filhos = () => [...el.childNodes].flatMap(limparNo)
    if (!BLOCOS.has(tag) && !MARCAS.has(tag)) return filhos() // span, font etc.: fica só o conteúdo
    const novo = doc.createElement(tag === 'B' ? 'strong' : tag === 'I' ? 'em' : tag === 'STRIKE' || tag === 'DEL' ? 's' : tag.toLowerCase())
    if (tag === 'A') {
      const href = linkSeguro(el.getAttribute('href'))
      if (!href) return filhos()
      novo.setAttribute('href', href); novo.setAttribute('target', '_blank'); novo.setAttribute('rel', 'noopener noreferrer nofollow')
    }
    if (tag === 'IMG') {
      const src = el.getAttribute('src') ?? ''
      if (!IMAGEM_NOTA_OK.test(src) && !/^https:\/\/[^\s"'<>]+$/.test(src)) return []
      novo.setAttribute('src', src); novo.setAttribute('alt', (el.getAttribute('alt') ?? '').slice(0, 200))
      return [novo]
    }
    if (tag === 'UL' && el.getAttribute('data-tarefas') === 'sim') novo.setAttribute('data-tarefas', 'sim')
    if (tag === 'LI' && el.getAttribute('data-feito') === 'sim') novo.setAttribute('data-feito', 'sim')
    if (tag === 'TD' || tag === 'TH') for (const a of ['colspan', 'rowspan']) { const v = Number(el.getAttribute(a)); if (Number.isInteger(v) && v > 1 && v <= 20) novo.setAttribute(a, String(v)) }
    for (const f of filhos()) novo.appendChild(f)
    return [novo]
  }
  const saida = doc.createElement('div')
  for (const f of [...doc.body.childNodes].flatMap(limparNo)) saida.appendChild(f)
  return saida.innerHTML
}

/** Texto simples das anotações (vai para a IA e para a busca): tarefas viram [ ]/[x], listas viram "- ". */
export function textoDasAnotacoes(html: string, parser: DOMParser = new DOMParser()): string {
  const doc = parser.parseFromString(`<!doctype html><body>${html}</body>`, 'text/html')
  const linhas: string[] = []
  const andar = (no: Node, prefixo = ''): string => {
    if (no.nodeType === 3) return no.textContent ?? ''
    if (no.nodeType !== 1) return ''
    const el = no as Element, tag = el.tagName
    if (tag === 'IMG') return '[imagem]'
    if (tag === 'BR') return '\n'
    const dentro = () => [...el.childNodes].map((c) => andar(c, prefixo)).join('')
    if (tag === 'LI') {
      const marca = el.parentElement?.getAttribute('data-tarefas') === 'sim' ? (el.getAttribute('data-feito') === 'sim' ? '[x] ' : '[ ] ') : '- '
      linhas.push(prefixo + marca + dentro().trim()); return ''
    }
    if (tag === 'UL' || tag === 'OL') { for (const c of el.childNodes) andar(c, prefixo + (el.parentElement?.tagName === 'LI' ? '  ' : '')); return '' }
    if (tag === 'TR') { linhas.push([...el.children].map((c) => andar(c).trim()).join(' | ')); return '' }
    if (/^(P|H1|H2|H3|BLOCKQUOTE|PRE|DIV)$/.test(tag)) { const t = dentro().trim(); if (t) linhas.push((tag.startsWith('H') ? '# ' : tag === 'BLOCKQUOTE' ? '> ' : '') + t); return '' }
    if (tag === 'TABLE' || tag === 'TBODY' || tag === 'THEAD') { for (const c of el.childNodes) andar(c); return '' }
    if (tag === 'HR') { linhas.push('---'); return '' }
    return dentro()
  }
  for (const c of doc.body.childNodes) { const solto = andar(c).trim(); if (solto) linhas.push(solto) }
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').slice(0, 20000)
}
