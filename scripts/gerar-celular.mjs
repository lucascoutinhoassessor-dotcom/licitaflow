// Gera public/celular/motor.js: a tela e o motor do vigia do app LicitaForce para Android (celular/motor).
// Junta os mesmos módulos do Pregão ao Vivo (desktop/src) com o cliente do Supabase num arquivo só para o
// navegador. node:crypto vira um SHA-1 em JavaScript (impressões iguais às do computador) e node:fs um vazio.
// Usa o endereço e a chave PÚBLICA (anon) do Supabase do ambiente do build, como o site. Nunca a de serviço.
// Sem as variáveis (testes locais), gera mesmo assim e a página mostra "configuração ausente".
import { build } from 'esbuild'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { metadadosPainel } from './versoes-android.mjs'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')
function lerEnv(arquivo) {
  if (!existsSync(arquivo)) return {}
  const saida = {}
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) saida[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return saida
}
const env = { ...lerEnv(join(raiz, '.env')), ...lerEnv(join(raiz, '.env.local')), ...process.env }
const url = env.VITE_SUPABASE_URL ?? ''
const anon = env.VITE_SUPABASE_ANON_KEY ?? ''
const papel = (jwt) => { try { return JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString()).role } catch { return null } }
if (anon.startsWith('sb_secret_') || papel(anon) === 'service_role') {
  console.error('A chave do Supabase no ambiente é a de serviço. O app do celular só pode levar a chave pública (anon).')
  process.exit(1)
}
// Versão mais nova do app (a tela oferece o download quando o app instalado é mais antigo).
const gradle = readFileSync(join(raiz, 'celular/android/app/build.gradle.kts'), 'utf8')
const painel = metadadosPainel(gradle, process.env, raiz)
const versaoApp = painel.apps.sentinela?.nome ?? ''
const pastaDownload = join(raiz, 'public/baixar')
mkdirSync(pastaDownload, { recursive: true })
writeFileSync(join(pastaDownload, 'compilacao.json'), JSON.stringify(painel) + '\n')

const shims = {
  name: 'shims-node',
  setup(b) {
    b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: join(raiz, 'celular/motor/sha1.js') }))
    b.onResolve({ filter: /^node:fs$/ }, () => ({ path: join(raiz, 'celular/motor/vazio.js') }))
  },
}
await build({
  entryPoints: [join(raiz, 'celular/motor/painel.js')],
  outfile: join(raiz, 'public/celular/motor.js'),
  bundle: true, format: 'iife', platform: 'browser', target: ['chrome90'], minify: true, legalComments: 'none',
  define: { __SUPABASE_URL__: JSON.stringify(url), __SUPABASE_ANON__: JSON.stringify(anon), __VERSAO_APP__: JSON.stringify(versaoApp), __REVISAO_PAINEL__: JSON.stringify(painel.revisao), __CODIGO_APK_VIGIA__: JSON.stringify(painel.apps.sentinela?.codigo ?? null) },
  plugins: [shims], logLevel: 'warning',
})
console.log(`celular/motor.js pronto${url ? ' (' + new URL(url).hostname + ')' : ' (sem Supabase: só para teste)'} · app ${versaoApp}`)
