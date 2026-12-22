const {createHash} = require('node:crypto')
const {readFileSync, writeFileSync} = require('node:fs')

const idValido = /^[\w-]{4,128}$/
const vida = 10 * 60 * 1000
const capacidade = 64
const normalizar = jid => String(jid ?? '').replace(/:\d+@/, '@')

function criarTransporte({grupo, instancia, destinatarios = []} = {}, agora = Date.now, registrar = console.info) {
  const mensagens = new Map()
  const escopo = /^[\d-]{10,60}@g\.us$/.test(grupo ?? '') && /^[\w.-]{1,80}$/.test(instancia ?? '')
  const audiencia = new Set((Array.isArray(destinatarios) ? destinatarios : []).map(normalizar).filter(jid => /^\d{4,25}@(s\.whatsapp\.net|lid)$/.test(jid)))
  function prontos(nome, chave) {
    if (!escopo || nome !== instancia || chave?.remoteJid !== grupo || !idValido.test(chave.id ?? '')) return false
    for (const [id, entrada] of mensagens) if (entrada.expira <= agora()) mensagens.delete(id)
    return true
  }
  return {
    guardar(nome, saida) {
      const {key: chave, message: mensagem} = saida ?? {}
      if (!prontos(nome, chave) || chave.fromMe !== true) return
      const texto = mensagem?.conversation ?? mensagem?.extendedTextMessage?.text
      if (typeof texto !== 'string' || !texto || texto.length > 12000) return
      if (mensagens.size >= capacidade) mensagens.delete(mensagens.keys().next().value)
      mensagens.set(chave.id, {mensagem, expira: agora() + vida, recibo: null})
    },
    recuperar(nome, chave) {
      if (!prontos(nome, chave) || chave.fromMe === false) return undefined
      return mensagens.get(chave.id)?.mensagem
    },
    recibo(nome, chave, recibo) {
      if (!prontos(nome, chave) || chave.fromMe !== true || !audiencia.has(normalizar(recibo?.userJid))) return
      const anterior = mensagens.get(chave.id)
      const dataValida = valor => Number.isSafeInteger(Number(valor)) && Number(valor) > 0
      const estado = dataValida(recibo.readTimestamp) ? 'lida' : dataValida(recibo.receiptTimestamp) ? 'entregue' : null
      if (!anterior || !estado || anterior.recibo === estado || anterior.recibo === 'lida') return
      anterior.recibo = estado
      const correlacao = createHash('sha256').update(chave.id).digest('hex').slice(0, 16)
      registrar('[LicitaForce entrega]', estado, correlacao)
    },
  }
}

let escopo = {}
try { escopo = JSON.parse(readFileSync('/evolution/lf-grupo-transporte.json', 'utf8')) ?? {} } catch {}
module.exports = {...criarTransporte(escopo), criarTransporte}

if (require.main === module) {
  const [, , origem, destino] = process.argv
  if (!origem || !destino) throw new Error('Informe a origem e o destino do bundle')
  const original = readFileSync(origem)
  const checksum = createHash('sha256').update(original).digest('hex')
  if (checksum !== '71b49ea87b8d0d7b413b77d067e33a8720c2e95e136f632210c1424862ef6b44') {
    throw new Error('Bundle da Evolution fora da versão validada')
  }
  const ext = 'lfGrupoTransporte'
  const pontos = [
    ['async getMessage(e,t=!1){try{', `async getMessage(e,t=!1){try{if(!t){const lf=${ext}.recuperar(this.instance.name,e);if(lf)return lf;}`],
    ['Mt.default.isLong(l?.messageTimestamp)&&(l.messageTimestamp=l.messageTimestamp?.toNumber());let d=this.prepareMessage(l)',
      `Mt.default.isLong(l?.messageTimestamp)&&(l.messageTimestamp=l.messageTimestamp?.toNumber());${ext}.guardar(this.instance.name,l);let d=this.prepareMessage(l)`],
    ['let i=e["message-receipt.update"],n={};for(let r of i)',
      `let i=e["message-receipt.update"],n={};for(const lf of i)${ext}.recibo(this.instance.name,lf.key,lf.receipt);for(let r of i)`],
  ]
  let codigo = original.toString('utf8')
  for (const [trecho, novo] of pontos) {
    if (codigo.split(trecho).length !== 2) throw new Error('Trecho esperado do bundle não é único')
    codigo = codigo.replace(trecho, novo)
  }
  writeFileSync(destino, `const ${ext}=require('./lf-grupo-transporte.cjs');\n${codigo}`, {flag: 'wx'})
}
