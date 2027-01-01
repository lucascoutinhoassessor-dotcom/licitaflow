// Renovação da sessão do Compras.gov.br pelo mesmo caminho do próprio portal.
//
// O token de acesso do Compras.gov.br novo (sessionStorage.accessToken, um JWT) vence em poucos minutos. A página do
// portal renova sozinha quando ELA faz uma chamada e recebe 401: PUT /comprasnet-usuario/api/v2/sessao/fornecedor/retoken
// com o refreshToken guardado na mesma página (interceptor do comprasnet-web, conferido em 18/12/2026). Parada numa
// tela, a página não chama nada; as leituras do vigia usavam o token direto e, no primeiro 401 por vencimento, davam a
// sessão como encerrada. O portal então pedia um login novo (e o gov.br, o captcha) muito antes de a sessão acabar.
//
// Aqui as leituras fazem o que a própria página faria: renovam antes de vencer e, num 401, renovam uma vez e repetem.
// Nada de senha, captcha ou outro cliente: é a sessão que o próprio usuário abriu, renovada pelo endpoint que o portal
// usa. Quando a renovação é recusada (refreshToken vencido ou encerrado), o portal realmente exige login: aí sim a
// leitura devolve 401 e o vigia para e pede ao usuário que valide a conexão. Falha de rede na renovação NÃO é logout.
//
// O token continua só dentro da página: este código roda nela e devolve apenas status e corpo das leituras.

/** Quanto antes do vencimento o token já é renovado (o ciclo do celular é de 1 minuto). */
const ANTECEDENCIA_MS = 3 * 60_000

/**
 * Trecho de JavaScript que define `__lfSessao` dentro da página do portal. Vai no começo de cada código de leitura.
 * - token(): o token atual, renovado antes se faltar menos de ANTECEDENCIA_MS para vencer;
 * - pedir(url, opcoes): fetch com o token; num 401 renova uma vez e repete. A resposta final ganha `__lfRenovacao`
 *   quando a renovação não deu certo (motivo e status), para quem chama saber se foi logout ou rede.
 * Uma renovação por vez na página inteira (window.__lfRenovando), mesmo com várias leituras ao mesmo tempo.
 */
function preambulo() {
  return `const __lfSessao = (() => {
    const AC = 'accessToken', RT = 'refreshToken';
    const ler = (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
    const dados = (t) => { try { const p = JSON.parse(atob(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); return { exp: typeof p.exp === 'number' ? p.exp * 1000 : null, tipo: p.tipo || null }; } catch (e) { return { exp: null, tipo: null }; } };
    const RETOKEN = '/comprasnet-usuario/api/v2/sessao/fornecedor/retoken';
    async function renovar() {
      if (window.__lfRenovando) return window.__lfRenovando;
      const antes = ler(AC), rt = ler(RT);
      if (!rt) return { ok: false, motivo: 'sem_refresh', status: 401 };
      if (!/(^|\\.)serpro\\.gov\\.br$/.test(location.hostname)) return { ok: false, motivo: 'fora_do_portal', status: 0 };
      const d = dados(antes || rt);
      if (d.tipo && d.tipo !== 'F') return { ok: false, motivo: 'nao_fornecedor', status: 0 };
      const r = dados(rt);
      if (r.exp && r.exp <= Date.now()) return { ok: false, motivo: 'refresh_vencido', status: 401 };
      window.__lfRenovando = (async () => {
        try {
          const resp = await fetch(location.origin + RETOKEN, { method: 'PUT', headers: { Authorization: 'Bearer ' + rt, Accept: 'application/json' }, cache: 'no-store' });
          if (!resp.ok) {
            // A própria página pode ter renovado no mesmo instante (o refreshToken antigo deixa de valer).
            if (ler(AC) && ler(AC) !== antes) return { ok: true, motivo: 'renovado_pela_pagina' };
            return { ok: false, motivo: resp.status === 401 || resp.status === 403 ? 'recusada' : 'servidor', status: resp.status };
          }
          const j = await resp.json().catch(() => null);
          if (!j || typeof j.accessToken !== 'string') return { ok: false, motivo: 'resposta', status: 0 };
          sessionStorage.setItem(AC, j.accessToken);
          if (typeof j.refreshToken === 'string') sessionStorage.setItem(RT, j.refreshToken);
          window.__lfRenovadoEm = Date.now();
          return { ok: true, motivo: 'renovado' };
        } catch (e) { return { ok: false, motivo: 'rede', status: 0 }; }
        finally { setTimeout(() => { window.__lfRenovando = null; }, 0); }
      })();
      return window.__lfRenovando;
    }
    async function token() {
      const t = ler(AC);
      if (!t) return null;
      const exp = dados(t).exp;
      if (exp && exp - Date.now() < ${ANTECEDENCIA_MS}) { const r = await renovar(); if (r.ok) return ler(AC); if (exp <= Date.now() && r.status !== 0) return null; }
      return t;
    }
    async function pedir(url, opcoes) {
      const o = opcoes || {};
      const com = (t) => fetch(url, { ...o, headers: { ...(o.headers || {}), Authorization: 'Bearer ' + t } });
      const t = await token();
      if (!t) return null;
      let r = await com(t);
      if (r.status === 401) {
        const n = await renovar();
        if (n.ok) r = await com(ler(AC));
        else r.__lfRenovacao = n;
      }
      return r;
    }
    return { ler, token, renovar, pedir };
  })();`
}

/**
 * Código de leitura padrão (chat, quadro, itens): GET de cada endereço com a sessão da página.
 * Resposta 401 com a renovação recusada continua 401 (logout de verdade). 401 cuja renovação falhou por rede vira
 * status 0 (não derruba a sessão: tenta de novo no próximo ciclo).
 */
function codigoLerComSessao(lista, { limiteCorpo = 1_500_000, marcarGrande = false } = {}) {
  return `(async () => {
    ${preambulo()}
    if (!__lfSessao.ler('accessToken')) return [{ url: null, ok: false, status: 0, sessao: false }];
    const saida = [];
    for (const url of ${JSON.stringify(lista)}) {
      try {
        const r = await __lfSessao.pedir(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (!r) { saida.push({ url, ok: false, status: 401, renovacao: 'token_vencido' }); continue; }
        const corpo = r.ok ? await r.text() : '';
        const ren = r.__lfRenovacao;
        const status = r.status === 401 && ren && ren.status === 0 ? 0 : r.status;
        const item = { url, ok: r.ok, status, corpo: corpo.length > ${limiteCorpo} ? '' : corpo };
        if (${marcarGrande ? 'true' : 'false'}) item.grande = corpo.length > ${limiteCorpo};
        if (ren) item.renovacao = ren.motivo;
        if (status === 429) {
          const s = Number(r.headers && r.headers.get && r.headers.get('Retry-After'));
          if (s > 0) item.esperar = Math.min(s, 3600);
        }
        saida.push(item);
        // O portal pediu para esperar: os endereços seguintes só aumentariam o bloqueio.
        if (status === 429) break;
      } catch (e) { saida.push({ url, ok: false, status: 0, erro: String((e && e.message) || e).slice(0, 200) }); }
    }
    return saida;
  })()`
}

/**
 * Manutenção da sessão (roda a cada ciclo, sem ler nada do pregão): renova o token se estiver perto de vencer.
 * Devolve uma lista de um item (formato das leituras) com o estado da sessão, nunca o token:
 * { sessao: true|false, exp, refreshExp, renovou, motivo }.
 */
function codigoManterSessao() {
  return `(async () => {
    ${preambulo()}
    const dados = (t) => { try { const p = JSON.parse(atob(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); return typeof p.exp === 'number' ? p.exp * 1000 : null; } catch (e) { return null; } };
    const t = __lfSessao.ler('accessToken');
    if (!t) return [{ url: null, ok: false, status: 0, sessao: false, motivo: 'sem_token' }];
    const exp = dados(t);
    let renovou = false, motivo = 'em_dia';
    if (exp && exp - Date.now() < ${ANTECEDENCIA_MS}) {
      const r = await __lfSessao.renovar();
      renovou = !!r.ok; motivo = r.motivo;
      if (!r.ok && r.status !== 0 && exp <= Date.now()) return [{ url: null, ok: false, status: 401, sessao: false, motivo }];
    }
    return [{ url: null, ok: true, status: 200, sessao: true, renovou, motivo, exp: dados(__lfSessao.ler('accessToken')), refreshExp: dados(__lfSessao.ler('refreshToken')) }];
  })()`
}

module.exports = { ANTECEDENCIA_MS, preambulo, codigoLerComSessao, codigoManterSessao }
