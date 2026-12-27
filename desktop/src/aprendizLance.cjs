// Aprende como cada sala envia um lance, observando o primeiro lance que o PRÓPRIO usuário deu à mão naquele item.
// O programa não conhece (nem adivinha) o endereço de envio de BLL, BNC, Licitanet e Portal de Compras Públicas.
// Um envio só vira modelo quando:
//  - é um POST/PUT da página do portal com um único valor de lance reconhecível;
//  - o portal respondeu com sucesso; e
//  - a própria sala passou a mostrar aquele valor num único item (isso diz qual é o item e que o valor está certo).
// Depois a máquina repete o mesmo envio trocando só o valor, e só naquele item daquele processo.
// O modelo (com os cabeçalhos da sessão) fica apenas na memória: nunca vai para o disco, o registro ou o LicitaForce.
'use strict'
const { abrirEmbrulho, texto } = require('./conectores/tabelas.cjs')

const CONFIRMAR_MS = 45_000
const PARECE_LANCE = /lance|bid|ofert|offer/i
const NAO_LANCE = /login|senha|password|chat|mensag|proposta|cancel|exclu|delete|remov|intencao|recurso/i
const CAMPO_VALOR = /valor|lance|pre[cç]o|price|oferta|amount|(^|[^a-z])bid(value)?$|value$/i
const CAMPO_ID = /(^|[._])?id[A-Z_]|id$|codigo|numero|token|tipo|item$|lote$|quantidade|data|hora/i
// Código de captcha vale para um envio só, e quem o resolve é o usuário: esse envio nunca é repetido.
const CAPTCHA = /captcha|^token$/i
const CABECALHO = /^(content-type|accept|authorization|x-.+|requestverificationtoken|.*(csrf|xsrf).*)$/i
const SEGREDO = /token|senha|password|authorization|cookie|csrf|xsrf|verification/i

/** Lê um valor em dinheiro e guarda como ele foi escrito, para escrever o próximo igual. */
function lerFormato(v) {
  if (typeof v === 'number') return v > 0 && Number.isFinite(v) ? { valor: v, tipo: 'numero' } : null
  if (typeof v !== 'string') return null
  const m = v.match(/^(\s*(?:R\$\s*)?)(\d[\d.,]*)(\s*)$/)
  if (!m) return null
  const n = m[2]
  if (/^(\d+|\d{1,3}(?:\.\d{3})+),\d{1,4}$/.test(n)) {
    return { valor: Number(n.replace(/\./g, '').replace(',', '.')), tipo: 'virgula', milhar: n.includes('.'), casas: n.split(',')[1].length, antes: m[1], depois: m[3] }
  }
  // "1.234" pode ser mil e duzentos ou um e pouco: ambíguo, não aprende.
  if (/^\d{1,3}(\.\d{3})+$/.test(n)) return null
  if (/^\d+(\.\d{1,4})?$/.test(n)) return { valor: Number(n), tipo: 'ponto', casas: (n.split('.')[1] ?? '').length, antes: m[1], depois: m[3] }
  return null
}

function escrever(f, valor) {
  if (f.tipo === 'numero') return valor
  const precisa = (String(Number(valor.toFixed(4))).split('.')[1] ?? '').length
  const fixo = valor.toFixed(Math.max(f.casas, precisa))
  if (f.tipo === 'ponto') return f.antes + fixo + f.depois
  const [int, dec = '00'] = fixo.split('.')
  return f.antes + (f.milhar || (int.length > 3 && f.valor < 1000) ? int.replace(/\B(?=(\d{3})+$)/g, '.') : int) + ',' + dec + f.depois
}

/** Campos simples do corpo: [caminho, valor]. */
function campos(o, caminho = [], saida = []) {
  if (o == null || caminho.length > 6 || saida.length > 300) return saida
  if (typeof o !== 'object') { saida.push([caminho, o]); return saida }
  for (const [k, v] of Object.entries(o)) campos(v, [...caminho, k], saida)
  return saida
}
function trocar(o, caminho, v) {
  const copia = JSON.parse(JSON.stringify(o))
  let alvo = copia
  for (const k of caminho.slice(0, -1)) alvo = alvo[k]
  alvo[caminho.at(-1)] = v
  return copia
}
const nomeDe = (caminho) => String([...caminho].reverse().find((k) => !/^\d+$/.test(k)) ?? '')

function lerCorpo(corpo, tipo) {
  const s = String(corpo ?? '')
  if (/^\s*[[{]/.test(s)) { try { return { formato: 'json', dados: JSON.parse(s) } } catch { return null } }
  if (!/=/.test(s) || /multipart|text\/plain/i.test(tipo) || s.length > 50_000) return null
  return { formato: 'form', dados: [...new URLSearchParams(s)] }
}

/** Reconhece um envio de lance. Devolve null quando não parece lance ou quando há qualquer ambiguidade. */
function reconhecer({ url, metodo, cabecalhos = {}, corpo }) {
  if (!/^(POST|PUT|PATCH)$/.test(metodo ?? '') || !/^https:\/\//.test(url)) return null
  let caminho
  try { caminho = new URL(url).pathname } catch { return null }
  if (NAO_LANCE.test(caminho)) return null
  const tipo = String(Object.entries(cabecalhos).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '')
  // BLL e BNC mandam os dados no próprio endereço (?param1=…&param2=…), com o corpo vazio.
  const busca = [...new URL(url).searchParams]
  if (busca.some(([n]) => CAPTCHA.test(n))) return null
  const lido = String(corpo ?? '').trim() ? lerCorpo(corpo, tipo) : busca.length ? { formato: 'url', dados: busca } : null
  if (!lido) return null
  const lista = lido.formato === 'json' ? campos(lido.dados) : lido.dados.map(([k, v], i) => [[String(i), k], v])
  const nome = (c) => (lido.formato === 'json' ? nomeDe(c) : c[1])
  if (lista.some(([c]) => /captcha/i.test(nome(c)) || (lido.formato !== 'json' && CAPTCHA.test(nome(c))))) return null
  if (!PARECE_LANCE.test(caminho) && !lista.some(([c]) => PARECE_LANCE.test(nome(c)))) return null
  // Parâmetro sem nome (param2=10,50) só conta se estiver escrito como dinheiro; a sala confirma depois.
  const semNome = ([c, v]) => /^param\d+$/.test(nome(c)) && /^\s*(R\$\s*)?\d[\d.]*,\d{2,4}\s*$/.test(String(v))
  const valores = lista.filter(([c, v]) => (CAMPO_VALOR.test(nome(c)) && !CAMPO_ID.test(nome(c))) || semNome([c, v]))
    .map(([c, v]) => ({ caminho: c, formato: lerFormato(v), bruto: v })).filter((x) => x.bruto != null && x.bruto !== '' && typeof x.bruto !== 'boolean')
  // Um campo de valor ilegível, ou dois valores diferentes (unitário e total, por exemplo): não dá para repetir com segurança.
  if (!valores.length || valores.some((x) => !x.formato || !(x.formato.valor > 0)) || new Set(valores.map((x) => x.formato.valor)).size !== 1) return null
  const guardados = Object.fromEntries(Object.entries(cabecalhos).filter(([k]) => CABECALHO.test(k)))
  return { url, metodo, cabecalhos: guardados, ...lido, valores, valor: valores[0].formato.valor }
}

/** O envio parece um lance, mas leva um código de captcha. */
function pedeCaptcha({ url, metodo, corpo }) {
  if (!/^(POST|PUT|PATCH)$/.test(metodo ?? '')) return false
  let u
  try { u = new URL(url) } catch { return false }
  if (NAO_LANCE.test(u.pathname) || !PARECE_LANCE.test(u.pathname)) return false
  return [...u.searchParams.keys()].some((n) => CAPTCHA.test(n)) || /captcha/i.test(String(corpo ?? ''))
}

function montarCorpo(m, valor) {
  if (m.formato === 'json') return JSON.stringify(m.valores.reduce((d, x) => trocar(d, x.caminho, escrever(x.formato, valor)), m.dados))
  const pares = m.dados.map(([k, v]) => [k, v])
  for (const x of m.valores) pares[Number(x.caminho[0])][1] = escrever(x.formato, valor)
  return new URLSearchParams(pares).toString()
}
/** Endereço e corpo do próximo envio. */
function montarEnvio(m, valor) {
  if (m.formato !== 'url') return { url: m.url, body: montarCorpo(m, valor) }
  const u = new URL(m.url)
  u.search = montarCorpo(m, valor)
  return { url: u.href }
}

/** Só os nomes dos campos de um envio não reconhecido, para o suporte ajustar o conector. */
function nomesDosCampos({ corpo, cabecalhos = {} }) {
  const lido = lerCorpo(corpo, String(cabecalhos['Content-Type'] ?? cabecalhos['content-type'] ?? ''))
  if (!lido) return ''
  return (lido.formato === 'json' ? campos(lido.dados).map(([c]) => c.join('.')) : lido.dados.map(([c]) => c)).slice(0, 80).join(', ')
}

/** Corpo sem segredos, para a amostra local do modo descoberta. */
function semSegredos(m) {
  const lista = m.formato === 'json' ? campos(m.dados).map(([c, v]) => [c.join('.'), v]) : m.dados
  return JSON.stringify(Object.fromEntries(lista.map(([k, v]) => [k, SEGREDO.test(k) ? '(oculto)' : v])))
}

const ERRO_TEXTO = /erro|inv[aá]lid|recus|n[aã]o (foi|[eé]|pode|permit)|aguard|interval|expirad|encerrad|superior|menor que|maior que|falh/i
const lerJson = (s) => { try { const j = JSON.parse(s); return j && typeof j === 'object' ? j : null } catch { return null } }
const marcas = (j) => Object.fromEntries(campos(j).filter(([, v]) => typeof v === 'boolean').map(([c, v]) => [c.join('.'), v]))
const textos = (j) => campos(j).filter(([, v]) => typeof v === 'string' && v.length > 3).map(([, v]) => v)
const semBusca = (u) => String(u).replace(/\?.*/, '')
const semNumeros = (s) => String(s ?? '').replace(/[\d.,:/-]+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 2000)

/**
 * Compara a resposta de um lance automático com a do lance manual que deu certo. Só é "aceito" se for igual na forma;
 * recusa clara vira recusa; qualquer outra coisa é incerta (status 0: a máquina para o item e pede para conferir).
 */
function interpretar(r, modelo) {
  if (!r?.ok) return r
  if (r.login) return { ok: false, status: 401, mensagem: 'O portal pediu o login de novo.' }
  const incerta = { ok: false, status: 0, mensagem: 'O portal respondeu de um jeito diferente do lance feito à mão.' }
  const ea = abrirEmbrulho(modelo.resposta), eb = abrirEmbrulho(r.corpo)
  if (eb && /^(error|warning)$/i.test(eb.modal) && ea?.modal !== eb.modal) return { ok: false, status: 422, mensagem: texto(eb.html).slice(0, 300) || 'O portal recusou o lance.' }
  if (ea && eb) return ea.modal === eb.modal ? { ok: true, status: r.status, mensagem: '' } : incerta
  const antes = lerJson(modelo.resposta), agora = lerJson(r.corpo)
  if (antes && agora) {
    const a = marcas(antes), b = marcas(agora)
    const conhecidos = new Set(textos(antes).map(semNumeros))
    const erro = textos(agora).find((t) => ERRO_TEXTO.test(t) && !conhecidos.has(semNumeros(t)))
    if (erro) return { ok: false, status: 422, mensagem: erro.slice(0, 300) }
    const mudou = Object.keys({ ...a, ...b }).some((k) => a[k] !== b[k])
    const mesmasChaves = Object.keys(antes).sort().join() === Object.keys(agora).sort().join()
    return mudou || !mesmasChaves ? incerta : { ok: true, status: r.status, mensagem: '' }
  }
  if (antes || agora) return incerta
  return semNumeros(modelo.resposta) === semNumeros(r.corpo) ? { ok: true, status: r.status, mensagem: '' } : incerta
}

function criarAprendiz({ agora = () => Date.now() } = {}) {
  const modelos = new Map() // `${chave}|${item}` → modelo
  const pendentes = new Map() // `${janela}:${id do pedido}` → envio manual esperando resposta e confirmação da sala
  const proprios = [] // envios da máquina: não são lance manual
  const semProva = new Set() // processos em que o lance manual foi visto, mas a sala não o confirmou
  const comCaptcha = new Set()
  const k = (chave, item) => `${chave}|${item}`
  const igual = (a, b) => a != null && Math.abs(Number(a) - b) < 1e-6

  return {
    /** A página enviou algo. Devolve o envio reconhecido (para a amostra local) ou null. */
    observar(req, { chave, janela, estado }) {
      for (const m of modelos.values()) {
        // Token renovado pela página: o modelo da mesma janela e servidor acompanha.
        if (m.janela !== janela || new URL(m.url).origin !== (() => { try { return new URL(req.url).origin } catch { return '' } })()) continue
        for (const [nome, v] of Object.entries(req.cabecalhos ?? {})) {
          const usado = Object.keys(m.cabecalhos).find((x) => x.toLowerCase() === nome.toLowerCase())
          if (usado && SEGREDO.test(nome)) m.cabecalhos[usado] = v
        }
      }
      const m = reconhecer(req)
      if (!m) { if (chave && pedeCaptcha(req)) comCaptcha.add(chave); return null }
      const i = proprios.findIndex((p) => semBusca(p.url) === semBusca(m.url) && igual(p.valor, m.valor) && agora() - p.em < 20_000)
      if (i >= 0) { proprios.splice(i, 1); return null }
      if (!chave) return m
      // Itens que já mostravam esse valor não servem de prova.
      const antes = new Map([...estado.values()].filter((it) => it.chave === chave).map((it) => [it.item, { meu: it.meu, melhor: it.melhor }]))
      pendentes.set(`${janela}:${req.id}`, { ...m, chave, janela, antes, em: agora(), resposta: null })
      return m
    },
    esperando: (janela, id) => pendentes.has(`${janela}:${id}`),
    /** Resposta do portal ao envio manual. */
    respondeu(janela, id, status, corpo) {
      const p = pendentes.get(`${janela}:${id}`)
      if (!p) return
      if (!(status >= 200 && status < 300) || /^error$/i.test(abrirEmbrulho(corpo)?.modal ?? '')) { pendentes.delete(`${janela}:${id}`); return }
      p.resposta = String(corpo ?? '').slice(0, 20_000)
    },
    falhou: (janela, id) => { pendentes.delete(`${janela}:${id}`) },
    /** Confere se a sala já mostra o lance manual. Devolve os itens que acabaram de ser aprendidos. */
    conferir(estado) {
      const prontos = []
      for (const [id, p] of pendentes) {
        if (agora() - p.em > CONFIRMAR_MS) { pendentes.delete(id); semProva.add(p.chave); continue }
        if (p.resposta == null) continue
        const itens = [...estado.values()].filter((it) => it.chave === p.chave)
        const mudou = (campo) => itens.filter((it) => igual(it[campo], p.valor) && !igual(p.antes.get(it.item)?.[campo], p.valor))
        // "Meu lance" é a melhor prova; sem ele, o melhor lance da sala. Precisa apontar um item só.
        const meus = mudou('meu'), achados = meus.length ? meus : mudou('melhor')
        if (achados.length !== 1) continue
        pendentes.delete(id)
        modelos.set(k(p.chave, achados[0].item), p)
        semProva.delete(p.chave)
        // Sala que não informa "meu lance": o programa sabe qual foi, porque viu o envio e a confirmação.
        if (achados[0].meu == null) achados[0].meu = p.valor
        prontos.push({ chave: p.chave, item: achados[0].item, valor: p.valor })
      }
      return prontos
    },
    exigeCaptcha: (chave) => comCaptcha.has(chave),
    naoConfirmado: (chave) => semProva.has(chave),
    modelo: (chave, item) => modelos.get(k(chave, item)) ?? null,
    /** Janela fechada ou login encerrado: o que foi aprendido nela não vale mais. */
    esquecer(janela) {
      for (const mapa of [modelos, pendentes]) for (const [id, m] of mapa) if (janela == null || m.janela === janela) mapa.delete(id)
    },
    /** Código que roda dentro da página do portal: o mesmo envio do usuário, com o valor novo. */
    codigo(chave, item, valor) {
      const m = modelos.get(k(chave, item))
      if (!m || !(valor > 0)) throw new Error('Lance inválido')
      proprios.push({ url: m.url, valor, em: agora() })
      if (proprios.length > 50) proprios.shift()
      const envio = montarEnvio(m, valor)
      const opcoes = { method: m.metodo, headers: m.cabecalhos, ...(envio.body != null ? { body: envio.body } : {}), credentials: 'include' }
      return `(async () => {
        try {
          const r = await fetch(${JSON.stringify(envio.url)}, ${JSON.stringify(opcoes)});
          const corpo = (await r.text()).slice(0, 20000);
          let mensagem = '';
          if (!r.ok) { try { const j = JSON.parse(corpo); mensagem = j.message || j.mensagem || j.detail || j.erro || ''; } catch (e) { mensagem = corpo.replace(/<[^>]+>/g, ' ').slice(0, 300); } }
          return { ok: r.ok, status: r.status, corpo, mensagem: String(mensagem).slice(0, 300), login: r.redirected && /login|entrar|signin/i.test(r.url) };
        } catch (e) { return { ok: false, status: 0, mensagem: String((e && e.message) || e).slice(0, 200) }; }
      })()`
    },
    interpretar: (r, chave, item) => { const m = modelos.get(k(chave, item)); return m ? interpretar(r, m) : { ok: false, status: 0, mensagem: 'Envio não confirmado.' } },
  }
}

module.exports = { criarAprendiz, reconhecer, montarCorpo, montarEnvio, interpretar, lerFormato, escrever, semSegredos, nomesDosCampos }
