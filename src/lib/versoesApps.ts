// Versão publicada de cada app, lida dos próprios arquivos do repositório no build do site:
//  - LicitaForce e LicitaForce Sentinela: celular/android/app/build.gradle.kts (versionName de cada flavor);
//  - Pregão ao Vivo: desktop/package.json.
// O app Android só é publicado no merge para o main, junto com este build: as duas pontas andam juntas.
import gradle from '../../celular/android/app/build.gradle.kts?raw'
import pacoteDesktop from '../../desktop/package.json?raw'

export type AppLicitaForce = 'licitaforce' | 'sentinela' | 'pregao'

function versaoDoFlavor(texto: string, flavor: string): string {
  const i = texto.indexOf(`create("${flavor}")`)
  if (i < 0) return ''
  return texto.slice(i).match(/versionName\s*=\s*"([\d.]+)"/)?.[1] ?? ''
}

export function versoesPublicadas(textoGradle = gradle, textoPacote = pacoteDesktop): Record<AppLicitaForce, string> {
  let pregao = ''
  try { pregao = String(JSON.parse(textoPacote).version ?? '') } catch { /* sem versão */ }
  return { licitaforce: versaoDoFlavor(textoGradle, 'licitaforce'), sentinela: versaoDoFlavor(textoGradle, 'sentinela'), pregao }
}

/** -1, 0 ou 1, comparando número a número ("1.2.10" > "1.2.9"). */
export function compararVersoes(a: string, b: string): number {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}
