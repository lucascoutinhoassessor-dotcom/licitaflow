import { execFileSync } from 'node:child_process'

export function metadadosPainel(gradle, env = process.env, raiz = process.cwd()) {
  let sha = env.VERCEL_GIT_COMMIT_SHA || env.GITHUB_SHA || ''
  if (!sha) {
    try { sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() }
    catch { /* compilação fora do Git */ }
  }
  const revisao = /^[a-f0-9]{40}$/i.test(sha) ? sha.slice(0, 8).toLowerCase() : null
  const apps = Object.fromEntries(['licitaforce', 'sentinela'].map((id) => {
    const bloco = gradle.match(new RegExp('^([ \\t]*)create\\("' + id + '"\\)[ \\t]*\\{([\\s\\S]*?)^\\1\\}', 'm'))?.[2] || ''
    const codigo = Number(bloco.match(/\bversionCode\s*=\s*(\d+)/)?.[1] || 0)
    const nome = bloco.match(/\bversionName\s*=\s*"(\d+\.\d+\.\d+)"/)?.[1]
    return [id, codigo > 0 && Number.isSafeInteger(codigo) && nome ? { codigo, nome } : null]
  }))
  return { revisao, apps }
}
