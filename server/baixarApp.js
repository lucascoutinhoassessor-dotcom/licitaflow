/**
 * Entrega o app Android pelo próprio domínio (licitaforce.com.br/baixar/licitaforce.apk). O arquivo continua
 * publicado na release "celular" do GitHub, mas o cliente não vê o GitHub: o download aparece como do LicitaForce.
 */
const RELEASE = 'https://github.com/lucascoutinhoassessor-dotcom/licitaflow/releases/download/celular/'
/** ?app=sentinela: o vigia; sem nada: o app LicitaForce (painel do site). */
export const APPS = {
  licitaforce: { origem: RELEASE + 'LicitaForce-App.apk', nome: 'LicitaForce.apk' },
  sentinela: { origem: RELEASE + 'LicitaForce-Celular.apk', nome: 'LicitaForce-Sentinela.apk' },
}
const LIMITE = 4 * 1024 * 1024 // resposta de função da Vercel: até 4,5 MB

const CODIGO_VALIDO = (v) => Number.isSafeInteger(v) && v > 0

async function versoesPublicadas(res, buscar) {
  try {
    const r = await buscar(RELEASE + 'versoes.json', { redirect: 'follow', signal: AbortSignal.timeout(5000) })
    if (!r.ok) throw new Error('Manifesto indisponível')
    const corpo = await r.text()
    if (corpo.length > 4096) throw new Error('Manifesto inválido')
    const d = JSON.parse(corpo)
    if (!CODIGO_VALIDO(d?.licitaforce) || !CODIGO_VALIDO(d?.sentinela)) throw new Error('Manifesto inválido')
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60')
    return res.status(200).json({ licitaforce: d.licitaforce, sentinela: d.sentinela })
  } catch {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(503).json({ error: 'Não foi possível confirmar as versões dos instaladores agora.' })
  }
}

export default async function handler(req, res, buscar = fetch) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Método não permitido' })
  if (req.method === 'GET' && req.query?.metadados === 'versoes') return versoesPublicadas(res, buscar)
  const app = APPS[req.query?.app === 'sentinela' ? 'sentinela' : 'licitaforce']
  try {
    const r = await buscar(app.origem, { redirect: 'follow' })
    if (!r.ok) throw new Error(`origem ${r.status}`)
    const corpo = Buffer.from(await r.arrayBuffer())
    if (corpo.length < 1024 || corpo.length > LIMITE || corpo[0] !== 0x50 || corpo[1] !== 0x4b) throw new Error('arquivo inesperado')
    res.setHeader('Content-Type', 'application/vnd.android.package-archive')
    res.setHeader('Content-Disposition', `attachment; filename="${app.nome}"`)
    res.setHeader('Content-Length', String(corpo.length))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    // A borda da Vercel guarda por 5 minutos: versão nova publicada chega logo.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600')
    return res.status(200).send(req.method === 'HEAD' ? '' : corpo)
  } catch {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(502).send('O download do app está indisponível agora. Tente de novo em instantes.')
  }
}
