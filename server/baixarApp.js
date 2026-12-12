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

export default async function handler(req, res, buscar = fetch) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Método não permitido' })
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
