// Confere, de dentro da página do Compras.gov.br, se a janela tem uma sessão de login. O token nunca sai da
// página: volta só uma marca curta (hash de 32 bits, para saber se é o mesmo token já recusado) e o vencimento.

const CODIGO_SESSAO = `(() => {
  const t = sessionStorage.getItem('accessToken');
  if (!t) return null;
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  let exp = null;
  try {
    const p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof p.exp === 'number') exp = p.exp * 1000;
  } catch (e) { /* token sem vencimento legível */ }
  return { marca: (h >>> 0).toString(36), exp };
})()`

/**
 * A sessão lida na página permite marcar o portal como logado de novo?
 * Não, se não há token, se ele já venceu ou se é o mesmo token que o portal recusou (401).
 */
function sessaoValida(s, { recusada = null, agora = Date.now() } = {}) {
  if (!s || typeof s.marca !== 'string' || !s.marca) return false
  if (typeof s.exp === 'number' && s.exp <= agora) return false
  return s.marca !== recusada
}

async function lerSessao(wc) {
  try { return await wc.executeJavaScript(CODIGO_SESSAO) } catch { return null }
}

module.exports = { CODIGO_SESSAO, sessaoValida, lerSessao }
