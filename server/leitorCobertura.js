// Verificação conservadora: aponta trechos explícitos sem transformar o texto em nova obrigação.
const normal = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
const compacto = s => normal(s).replace(/\[pagina \d+\]/gi,'').replace(/[^a-z0-9]/g,'')
const limpo = s => String(s ?? '').replace(/\[Página \d+\](?:\s*\d{1,4}\s*\/\s*\d{1,4}(?=\s))?/g,' ').replace(/\s+/g,' ').trim()
const TITULO_HABILITACAO = /(?:^|\s)(\d{1,2})\.\s*(?:da\s+)?habilitacao(?=\s|$)/gi
const MARCA_SECAO = /(?:^|\s)(\d{1,2}(?:\.\d{1,2})*)\.\s+(?=[a-z])/gi
const LETRA = /(?:^|\s)([a-z])\)\s+(?=[a-z])/gi
const ROMANO = /(?:^|\s)([ivxl]{1,6})\.\s+(?=[a-z])/gi
const TITULO_DOC = /documentacao|documentos|regularidade|qualificacao|declaraco|termo de compromisso/
const ROTULO_DECL = /(?:devera|deverao|deve|devem)\s+declarar\s+em\s+campo\s+proprio(?:\s+do\s+si\s*stema\s+eletro\s*nico)?\s*:/gi

function candidatos(d) {
 const src=d.texto??'', base=normal(src)
 const marcas=[...base.matchAll(MARCA_SECAO)]
 const achados=[]
 const guardar=(inicio,fim,ref)=>{
  const trecho=limpo(src.slice(inicio,fim))
  if(compacto(trecho).length<28)return
  const pagina=Number([...src.slice(0,inicio+1).matchAll(/\[Página (\d+)\]/g)].at(-1)?.[1])||null
  achados.push({documento:d.id,pagina,item:ref,texto:trecho.slice(0,270)})
 }
 for(const h of base.matchAll(TITULO_HABILITACAO)){
  const primeira=h.index+h[0].length
  const fim=marcas.find(s=>s.index>=primeira&&!s[1].includes('.')&&Number(s[1])>Number(h[1]))?.index??base.length
  // Só capítulos principais curtos: descarta referências falsas e sumários.
  if(fim-primeira>26000) continue
  const sub=marcas.filter(s=>s.index>=primeira&&s.index<fim&&s[1].startsWith(h[1]+'.'))
  for(let i=0;i<sub.length;i++){
   const a=sub[i], start=a.index+a[0].length, stop=sub[i+1]?.index??fim
   const sec=base.slice(start,stop)
   if(!TITULO_DOC.test(sec.slice(0,90)))continue
   const letras=[...sec.matchAll(LETRA)]
   if(letras.length===0 && /^termo de compromisso\b/.test(sec)) guardar(start,stop,a[1])
   for(let n=0;n<letras.length;n++){
    const l=letras[n]
    guardar(start+l.index+l[0].length,letras[n+1]?start+letras[n+1].index:stop,a[1]+' '+l[1]+')')
   }
  }
 }
 for(const dcl of base.matchAll(ROTULO_DECL)){
  const ini=dcl.index+dcl[0].length
  const proxima=marcas.find(s=>s.index>=ini&&/^\d/.test(s[1]))
  const fim=Math.min(proxima?.index??base.length,ini+5000)
  const sec=base.slice(ini,fim), r=[...sec.matchAll(ROMANO)]
  if(r.length<2)continue
  const pai=marcas.filter(x=>x.index<dcl.index).at(-1)?.[1]
  for(let i=0;i<r.length;i++)guardar(ini+r[i].index+r[i][0].length, r[i+1]?ini+r[i+1].index:fim,`Declaração ${r[i][1].toUpperCase()}${pai?' · '+pai:''}`)
 }
 return achados
}

export function avaliarCoberturaLeitor(documentos,resultado){
 const achados=documentos.filter(d=>d.id&&d.lido&&!d.escaneado&&d.texto).flatMap(candidatos)
 const fontes=[...resultado.habilitacao??[],...resultado.proposta??[],...resultado.participacao??[]]
  .map(x=>x.trecho).filter(t=>t?.conferido===true&&compacto(t?.texto).length>=28)
 const usados=new Set(), vistos=new Set(), pendentes=[]
 for(const a of achados){
  const chave=[a.documento,a.pagina,a.item,compacto(a.texto)].join('|')
  if(vistos.has(chave))continue
  vistos.add(chave)
  const parte=compacto(a.texto)
  const idx=fontes.findIndex((f,i)=>{
   if(usados.has(i)||a.documento!==f.documento)return false
   const s=compacto(f.texto)
   // Um único trecho só pode responder a um item. Pequenos cruzamentos não bastam.
   return parte.includes(s)||s.includes(parte)||s.includes(parte.slice(0,44))
  })
  if(idx>=0)usados.add(idx)
  else if(pendentes.length<60)pendentes.push(a)
 }
 return {versao:1,trechosIdentificados:vistos.size,trechosSemCitacao:vistos.size-usados.size,pendentes,
  arquivosComLimitacao:documentos.filter(d=>!d.lido||d.escaneado||(d.paginasLidas!=null&&d.paginasLidas<d.paginas)).map(d=>d.titulo)}
}
