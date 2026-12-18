// Área de Trabalho do Fornecedor (Comprasnet antigo): depois de escolher a empresa, o portal para no intro.htm,
// com o aviso do SICAF numa janela por cima. O Pregão ao Vivo segue sozinho para o Compras.gov.br novo (a lista de
// compras), como o app Sentinela no Android: o login gov.br e a empresa escolhida vão junto, sem novo login.

const host = (url) => { try { return new URL(url).hostname } catch { return '' } }
const caminho = (url) => { try { return new URL(url).pathname } catch { return '' } }

/** A página da Área de Trabalho do Fornecedor no Comprasnet antigo (nunca a da escolha da empresa). */
const ehAreaAntiga = (url) => /(^|\.)comprasnet\.gov\.br$/.test(host(url)) && /^\/intro\.htm$/i.test(caminho(url))

/** Aviso do SICAF aberto em janela depois da escolha da empresa: só informa, some sozinho. */
const ehAvisoSicaf = (url) => /(^|\.)comprasnet\.gov\.br$/.test(host(url)) && /^\/popup\/popup\.asp$/i.test(caminho(url))

/** A área antiga entrega a sessão ao Compras.gov.br novo numa janela: ela vai para a janela do portal. */
const ehPassagemParaNovo = (destino, atual) =>
  /(^|\.)estaleiro\.serpro\.gov\.br$/.test(host(destino)) && /(^|\.)comprasnet\.gov\.br$/.test(host(atual))

/**
 * Roda na página da área antiga. Procura um link direto para o portal novo; senão, abre no quadro principal o item
 * "Licitação e Dispensa (novo)" do menu (o menu é montado em JavaScript, sem links), que leva ao portal novo com a
 * sessão. Devolve o link, 'clicou', '' (a página ainda não é a área de trabalho) ou 'sem-caminho'.
 * O mesmo código do app Android (VigiaService.CODIGO_IR_PARA_COMPRAS).
 */
const CODIGO_IR_PARA_COMPRAS = `(function(){var docs=[];(function juntar(d){if(!d)return;docs.push(d);
try{var q=d.querySelectorAll('iframe,frame');for(var i=0;i<q.length;i++){try{juntar(q[i].contentDocument)}catch(e){}}}catch(e){}})(document);
var texto='',caminho=null,quadro=null;
for(var k=0;k<docs.length;k++){var d=docs[k];try{texto+=' '+((d.body&&d.body.innerText)||'')}catch(e){}
var as=d.querySelectorAll('a[href]');for(var i=0;i<as.length;i++){var h=as[i].href||'';
if(/iniciar-sessao|cnetmobile|comprasnet-web/i.test(h)&&h.indexOf('https://')===0)return h}
var fs=d.querySelectorAll('frame,iframe');for(var i=0;i<fs.length;i++){if(fs[i].name==='main2')quadro=fs[i]}
try{var w=d.defaultView;for(var n in w){if(/^Menu[0-9]+(_[0-9]+)+/.test(n)){var m=w[n];
if(m&&m.length>1&&/dispensa.*novo/i.test(String(m[0]))&&/^[/]/.test(String(m[1]))){caminho=String(m[1])}}}}catch(e){}}
if(!/trabalho do fornecedor|redirecionado/i.test(texto))return '';
if(!caminho)caminho='/assinadas/dispensa_eletronica.asp';
var url='https://www.comprasnet.gov.br'+caminho;
try{if(quadro){quadro.contentWindow.location.href=url}else{location.href=url}return 'clicou'}catch(e){return 'sem-caminho'}})()`

/**
 * Na área antiga, tenta seguir para o portal novo algumas vezes (os quadros do intro.htm carregam depois da página).
 * [executar] roda o código na página; [abrir] carrega um link direto; [aindaAqui] diz se a página ainda é a mesma.
 */
async function seguirParaNovo({ executar, abrir, aindaAqui, esperar = (ms) => new Promise((r) => setTimeout(r, ms)), tentativas = 6, intervaloMs = 1500 }) {
  for (let i = 0; i < tentativas; i++) {
    await esperar(i === 0 ? 800 : intervaloMs)
    if (!aindaAqui()) return 'saiu'
    let r = ''
    try { r = String(await executar(CODIGO_IR_PARA_COMPRAS) ?? '') } catch { r = '' }
    if (/^https:\/\//.test(r)) { abrir(r); return 'abriu' }
    if (r === 'clicou') return 'clicou'
    if (r === 'sem-caminho') return 'sem-caminho'
  }
  return 'desistiu'
}

module.exports = { ehAreaAntiga, ehAvisoSicaf, ehPassagemParaNovo, seguirParaNovo, CODIGO_IR_PARA_COMPRAS }
