/** Catálogo particular mantido na memória. Não efetua gravação, upload HTTP nem modifica orçamentos. */
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '))
const REGIMES = new Set(['com_desoneracao', 'sem_desoneracao', 'nao_identificado'])
const ESTADOS = new Set(['candidato_revisao', 'candidato_revisao_notas', 'aguarda_identificar_regime', 'sem_precos_confirmados'])
const LIMITE_LINHAS = 100_000
export const LIMITE_BYTES_REFERENCIA = 32 * 1024 * 1024
export type TipoReferencia = 'composicao' | 'insumo'
export type ItemReferenciaArquivo = {codigo:string; descricao:string; unidade:string; categoria:string; tipo:TipoReferencia; custoDecimal:string|null}
export type ReferenciaEngenhariaArquivo = {
  fonte:'PRÓPRIA'|'SINAPI'|'SICRO'; uf:string; competencia:string; regime:string; revisao:string;
  estado:string; itens:ItemReferenciaArquivo[]
}
const normal = (s:string) => s.normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase()
function falhar(msg:string):never {throw new Error(msg)}
function objeto(x:unknown):Record<string,unknown>{
  if (typeof x!=='object' || x===null || Array.isArray(x)) return falhar('Estrutura de referência inválida.')
  return x as Record<string,unknown>
}
function texto(v:unknown, max:number, opcional=false){
  const s=typeof v==='string'?v.trim():''
  if ((!opcional && !s) || s.length>max || Array.from(s).some(c=>{const n=c.charCodeAt(0);return n<9 || n===11 || n===12 || (n>=14 && n<32)})) return falhar('Campo obrigatório ou tamanho inválido.')
  return s
}
function metadados(uf:unknown,competencia:unknown,regime:unknown){
  const u=texto(uf,2), c=texto(competencia,7), r=texto(regime,30)
  if (!UFS.has(u) || !/^20\d\d-(0[1-9]|1[0-2])$/.test(c) || !REGIMES.has(r)) return falhar('Informe UF, competência AAAA-MM e regime válidos.')
  return {uf:u,competencia:c,regime:r}
}
function item(x:Record<string,unknown>){
  const tipo=x.tipo ?? 'composicao'
  if (tipo!=='composicao' && tipo!=='insumo') return falhar('Tipo precisa ser composicao ou insumo.')
  const bruto=x.custo_serie_decimal
  if (bruto!==null && (typeof bruto!=='string' || !/^\d{1,10}(?:[.,]\d{1,6})?$/.test(bruto) || Number(bruto.replace(',','.'))>1e9)) return falhar('Custo unitário inválido: informe um decimal simples ou deixe em branco.')
  const custoDecimal=typeof bruto==='string'?bruto.replace(',','.'):null
  return {tipo:tipo as TipoReferencia,codigo:texto(x.codigo,40),descricao:texto(x.descricao,2048),unidade:texto(x.unidade,60),categoria:texto(x.grupo,255,true),custoDecimal}
}
function verificarItens(itens:ItemReferenciaArquivo[]){
  if (itens.length<1 || itens.length>LIMITE_LINHAS) return falhar('O arquivo está vazio ou excede o limite de itens.')
  const codigos=new Set<string>()
  for (const i of itens){
    const k=i.tipo+':'+normal(i.codigo)
    if (codigos.has(k)) return falhar('Há código duplicado no mesmo tipo.')
    codigos.add(k)
  }
  return itens
}

export function lerSnapshotEngenharia(raw:string):ReferenciaEngenhariaArquivo {
  if (raw.length>LIMITE_BYTES_REFERENCIA) return falhar('O arquivo excede o limite de 32 MB.')
  const d=objeto(JSON.parse(raw)), m=objeto(d.meta), fonte=m.fonte
  if ((d.schema!==1&&d.schema!==2)||!ESTADOS.has(String(d.estado))||!Array.isArray(d.itens)||d.itens.length>LIMITE_LINHAS||(fonte!=='SINAPI'&&fonte!=='SICRO')||m.fixture===true)
    return falhar('Use apenas um snapshot local de avaliação SINAPI ou SICRO, não um arquivo de teste.')
  const meta=metadados(m.uf,m.competencia,m.regime)
  const itens=verificarItens(d.itens.map(x=>{
    const i=item(objeto(x))
    return {...i,custoDecimal:i.custoDecimal!==null&&Number(i.custoDecimal)>0?i.custoDecimal:null}
  }))
  return {...meta,fonte,revisao:texto(m.revisao,48),estado:String(d.estado),itens}
}

export const CABECALHO_CSV_REFERENCIA='codigo;descricao;unidade;tipo;categoria;custo;uf;competencia;regime'
function linhasCsv(bruto:string){
  const s=bruto.replace(/^\uFEFF/,'')
  const linhas:string[][]=[]
  let linha:string[]=[],campo='',aspas=false,fechado=false
  const campoFim=()=>{linha.push(campo);campo='';fechado=false}
  const linhaFim=()=>{campoFim();if(linha.some(c=>c.trim()!=='')) linhas.push(linha);linha=[];if(linhas.length>LIMITE_LINHAS+1) return falhar('O arquivo excede o limite de itens.')}
  for(let j=0;j<s.length;j++){
    const c=s[j]
    if(aspas){
      if(c==='"'){if(s[j+1]==='"'){campo+='"';j++}else{aspas=false;fechado=true}}else campo+=c
    }else if(c===';') campoFim()
    else if(c==='\r'||c==='\n'){if(c==='\r'&&s[j+1]==='\n')j++;linhaFim()}
    else if(c==='"'&&!campo&&!fechado) aspas=true
    else if(c==='"'||fechado) return falhar('Aspas inválidas no CSV.')
    else campo+=c
  }
  if(aspas) return falhar('Aspas não fechadas no CSV.')
  linhaFim()
  return linhas
}

export function lerCsvEngenharia(bruto:string,nome:string):ReferenciaEngenhariaArquivo {
  if (bruto.length>LIMITE_BYTES_REFERENCIA) return falhar('O arquivo excede o limite de 32 MB.')
  const linhas=linhasCsv(bruto)
  if(linhas.shift()?.join(';')!==CABECALHO_CSV_REFERENCIA||linhas.length===0) return falhar('Cabeçalho ou linhas do CSV fora do modelo.')
  const meta=metadados(...[linhas[0][6],linhas[0][7],linhas[0][8]] as [string,string,string])
  const itens=verificarItens(linhas.map(l=>{
    if(l.length!==9 || l[6].trim()!==meta.uf || l[7].trim()!==meta.competencia || l[8].trim()!==meta.regime)
      return falhar('Cada arquivo precisa ter uma única UF, competência e regime.')
    return item({codigo:l[0],descricao:l[1],unidade:l[2],tipo:l[3].trim(),grupo:l[4],custo_serie_decimal:l[5].trim()||null})
  }))
  return {...meta,fonte:'PRÓPRIA',revisao:texto(nome,255),estado:'arquivo_proprio',itens}
}

export function filtrarReferencia(itens:ItemReferenciaArquivo[],pesquisa:string,tipo:TipoReferencia|''){
  const termos=normal(pesquisa.slice(0,180)).split(/\s+/).filter(Boolean)
  return itens.filter(i=>{
    if(tipo&&i.tipo!==tipo)return false
    if(!termos.length)return true
    const alvo=normal([i.codigo,i.descricao,i.unidade,i.categoria].join(' '))
    return termos.every(t=>alvo.includes(t))
  })
}

/** Aplicação individual e explícita. Lotes oficiais em avaliação nunca geram preço aplicável. */
export function itemAdotavel(ref:Pick<ReferenciaEngenhariaArquivo,'fonte'>,i:ItemReferenciaArquivo){
  return ref.fonte==='PRÓPRIA' && i.tipo==='composicao' && i.custoDecimal!==null &&
    /^\d+(?:\.\d{1,4})?$/.test(i.custoDecimal) && Number(i.custoDecimal)<=1e6 &&
    i.descricao.length<=220 && i.codigo.length<=25 && i.unidade.length<=25
}
