/** Usa link conectado ao documento, incluindo a ponte de download do app Android. */
export function solicitarDownloadLocal(url:string,nome:string) {
  const a=document.createElement('a')
  a.href=url
  a.download=nome
  a.hidden=true
  document.body.appendChild(a)
  try { a.click() } finally { a.remove() }
}

/** O navegador e a ponte Android podem buscar o conteúdo depois que o clique retorna. */
export function revogarUrlLocalDepois(url:string) {
  return window.setTimeout(()=>URL.revokeObjectURL(url),60_000)
}
