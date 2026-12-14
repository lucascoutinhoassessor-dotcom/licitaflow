const ids = ['licitaforce', 'sentinela']
const formatoVersao = /^\d+\.\d+\.\d+$/
const formatoRevisao = /^[a-f0-9]{8}$/

export function estadoDaVersao(compilado, codigoPublicado, instalada) {
  const codigo = Number.isSafeInteger(codigoPublicado) && codigoPublicado > 0 ? codigoPublicado : null
  const disponivel = codigo !== null && compilado?.codigo === codigo && formatoVersao.test(compilado?.nome) ? compilado.nome : null
  const local = typeof instalada === 'string' && formatoVersao.test(instalada) ? instalada : null
  const mensagem = disponivel
    ? `APK publicado: ${disponivel} (build ${codigo}).`
    : codigo ? `APK publicado: build ${codigo}. O número da versão ainda não pôde ser confirmado.`
      : 'Não foi possível confirmar a versão do APK publicado agora.'
  let orientacao = null
  if (local && disponivel) {
    const a = local.split('.').map(Number), b = disponivel.split('.').map(Number)
    const i = a.findIndex((n, j) => n !== b[j])
    if (i === -1) orientacao = 'Instalador em dia. Para mudanças de tela, basta reabrir.'
    else if (a[i] < b[i]) orientacao = 'Há um instalador mais recente para este app.'
    else orientacao = 'A versão instalada está à frente deste instalador publicado.'
  }
  return { mensagem, local, orientacao }
}

export async function mostrarVersoes(doc, ambiente, buscar) {
  const json = async (caminho) => {
    try {
      const r = await buscar(caminho, { cache: 'no-cache' })
      return r.ok ? await r.json() : null
    } catch { return null }
  }
  const [painel, publicado] = await Promise.all([json('/baixar/compilacao.json'), json('/baixar/versoes.json')])
  const atual = doc.getElementById('revisao')
  atual.textContent = painel?.revisao && formatoRevisao.test(painel.revisao)
    ? `Revisão atual: ${painel.revisao}.`
    : 'Revisão do painel não identificada.'
  const normal = String(ambiente.navigator?.userAgent ?? '').match(/\bLicitaForceApp\/(\d+\.\d+\.\d+)(?=\s|\)|$)/)?.[1]
  let vigia = null
  try { vigia = ambiente.LFNativo?.versao?.() ?? null } catch { /* app não expõe a versão */ }
  for (const id of ids) {
    const { mensagem, local, orientacao } = estadoDaVersao(painel?.apps?.[id], publicado?.[id], id === 'licitaforce' ? normal : vigia)
    doc.getElementById(`${id}-publicado`).textContent = mensagem
    const instalado = doc.getElementById(`${id}-instalado`)
    instalado.hidden = !local
    if (local) instalado.textContent = `APK instalado: ${local}.`
    const texto = doc.getElementById(`${id}-orientacao`)
    texto.hidden = !orientacao
    if (orientacao) texto.textContent = orientacao
  }
}

if (typeof document !== 'undefined') void mostrarVersoes(document, window, fetch)
