// SHA-1 síncrono para o navegador: os módulos do vigia (os mesmos do Pregão ao Vivo) usam
// require('node:crypto').createHash('sha1'). No app do celular o esbuild troca node:crypto por este arquivo,
// e a impressão de cada evento fica idêntica à do computador (sem aviso repetido).
function sha1Hex(texto) {
  const bytes = new TextEncoder().encode(texto)
  const ml = bytes.length * 8
  const tam = (((bytes.length + 8) >> 6) + 1) * 64
  const m = new Uint8Array(tam)
  m.set(bytes); m[bytes.length] = 0x80
  const v = new DataView(m.buffer)
  v.setUint32(tam - 4, ml >>> 0); v.setUint32(tam - 8, Math.floor(ml / 2 ** 32))
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0
  const w = new Uint32Array(80)
  const rot = (x, n) => (x << n) | (x >>> (32 - n))
  for (let i = 0; i < tam; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = v.getUint32(i + t * 4)
    for (let t = 16; t < 80; t++) w[t] = rot(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1)
    let a = h0, b = h1, c = h2, d = h3, e = h4
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6
      const tmp = (rot(a, 5) + f + e + k + w[t]) >>> 0
      e = d; d = c; c = rot(b, 30) >>> 0; b = a; a = tmp
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0
  }
  return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('')
}

function createHash(alg) {
  if (alg !== 'sha1') throw new Error('Só sha1 no app do celular')
  let dados = ''
  const h = { update(s) { dados += String(s); return h }, digest(fmt) { if (fmt !== 'hex') throw new Error('Só hex'); return sha1Hex(dados) } }
  return h
}

module.exports = { createHash, sha1Hex }
