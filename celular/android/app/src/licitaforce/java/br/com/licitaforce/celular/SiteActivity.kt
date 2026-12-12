package br.com.licitaforce.celular

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.TypedValue
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast

/**
 * O app LicitaForce: o painel do site (licitaforce.com.br/app) em tela cheia, com o mesmo login do site.
 * O vigia do Compras.gov.br é outro app (LicitaForce Sentinela).
 */
class SiteActivity : Activity() {
    companion object {
        const val SITE = "https://licitaforce.com.br"
        private const val INICIO = "$SITE/app"
        private const val ESCOLHER_ARQUIVO = 7
        private const val LIMITE_ARQUIVO = 40 * 1024 * 1024

        /** Caminhos do site que abrem dentro do app (o resto, como /celular, é do painel do vigia). */
        fun doSite(url: String?): Boolean {
            val u = runCatching { Uri.parse(url) }.getOrNull() ?: return false
            return u.scheme == "https" && u.host == "licitaforce.com.br" && u.path?.startsWith("/celular") != true &&
                u.path?.startsWith("/baixar") != true
        }

        /**
         * Baixar arquivo gerado pela página (planilha, PDF): o WebView não baixa endereços blob:, então a página
         * entrega o conteúdo ao app, que grava em Downloads.
         */
        private const val BAIXAR_BLOB = """(function(){if(window.__lfBaixar)return;window.__lfBaixar=1;
function enviar(a){var h=a.href||'';if(h.indexOf('blob:')!==0)return false;
fetch(h).then(function(r){return r.blob()}).then(function(b){var f=new FileReader();f.onload=function(){
var s=String(f.result);LFSite.salvar(a.getAttribute('download')||'arquivo',b.type||'application/octet-stream',s.slice(s.indexOf(',')+1))};
f.readAsDataURL(b)});return true}
var c=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!enviar(this))c.call(this)};
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href^="blob:"]');if(a&&enviar(a))e.preventDefault()},true)})();void 0"""
    }

    private lateinit var site: WebView
    private val principal = Handler(Looper.getMainLooper())
    @Volatile private var urlAtual = ""
    private var escolha: ValueCallback<Array<Uri>>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        site = WebView(this).apply { setBackgroundColor(Color.parseColor("#0B1120")) }
        setContentView(site)

        configurarSite()
        // Avisos com o app fechado: permissão (Android 13+), canal com o som do LicitaForce e o token do aparelho.
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        Avisos.criarCanal(this)
        Avisos.aoToken = { principal.post { if (!isFinishing) avisarToken() } }
        Avisos.pedirToken(this)
        val pedido = intent?.data?.toString()
        when {
            savedInstanceState != null -> site.restoreState(savedInstanceState)
            pedido != null && doSite(pedido) -> site.loadUrl(pedido)
            else -> site.loadUrl(INICIO)
        }
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun configurarSite() {
        val versao = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: ""
        site.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            // O site reconhece o app por aqui (não oferece instalar de novo).
            userAgentString = "$userAgentString LicitaForceApp/$versao"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        site.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val url = request.url.toString()
                if (doSite(url)) return false
                abrirFora(url)
                return true
            }
            override fun onPageFinished(view: WebView, url: String?) {
                urlAtual = url ?: ""
                if (doSite(url)) { view.evaluateJavascript(BAIXAR_BLOB, null); avisarToken() }
            }
        }
        site.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(w: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                escolha?.onReceiveValue(null)
                escolha = cb
                return runCatching { startActivityForResult(p.createIntent(), ESCOLHER_ARQUIVO); true }
                    .getOrElse { escolha = null; cb.onReceiveValue(null); false }
            }
        }
        // Arquivo com endereço comum: o navegador baixa. Os gerados pela página (blob:) vêm pela ponte LFSite.
        site.setDownloadListener { url, _, _, _, _ ->
            if (url.startsWith("https://")) abrirFora(url)
            else if (!url.startsWith("blob:")) Toast.makeText(this, "Não deu para baixar este arquivo.", Toast.LENGTH_SHORT).show()
        }
        site.addJavascriptInterface(PonteSite(), "LFSite")
    }

    /** A página registra o aparelho na conta logada (src/lib/appNativo.ts) quando recebe este evento. */
    private fun avisarToken() {
        if (doSite(site.url)) site.evaluateJavascript("window.dispatchEvent(new Event('lf-app-token'))", null)
    }

    /** Só a página do LicitaForce grava arquivo, e só em Downloads. */
    inner class PonteSite {
        /** Token do Firebase deste aparelho ("" enquanto não chegou ou sem Firebase). */
        @JavascriptInterface fun tokenPush(): String = if (doSite(urlAtual)) Avisos.token else ""

        /** Não lidas do sino: a bandeja (e o número do ícone) fica só com essa quantidade, as mais novas. */
        @JavascriptInterface fun naoLidas(n: Int) {
            if (!doSite(urlAtual) || n < 0) return
            principal.post { Avisos.ajustarBandeja(this@SiteActivity, n) }
        }

        @JavascriptInterface fun salvar(nome: String, mime: String, base64: String) {
            principal.post {
                if (!doSite(site.url)) return@post
                val ok = runCatching { gravar(nome, mime, base64) }.getOrDefault(false)
                Toast.makeText(this@SiteActivity, if (ok) "Salvo em Downloads: ${limpo(nome)}" else "Não deu para salvar o arquivo.", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun limpo(nome: String) = nome.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").take(120).ifBlank { "arquivo" }

    private fun gravar(nome: String, mime: String, base64: String): Boolean {
        if (base64.length > LIMITE_ARQUIVO * 4 / 3 + 16) return false
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        if (Build.VERSION.SDK_INT < 29) return false
        val v = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, limpo(nome))
            put(MediaStore.MediaColumns.MIME_TYPE, mime.take(100))
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        }
        val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: return false
        contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
        return true
    }

    @Deprecated("API antiga, mas é a que funciona sem androidx.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == ESCOLHER_ARQUIVO) {
            escolha?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            escolha = null
            return
        }
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
    }

    private fun abrirFora(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val pedido = intent.data?.toString()
        if (pedido != null && doSite(pedido)) site.loadUrl(pedido)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        site.saveState(outState)
    }

    override fun onStop() {
        super.onStop()
        Versoes.aoSair(this)
    }

    override fun onResume() {
        super.onResume()
        site.onResume()
        Versoes.conferir(this)
    }

    override fun onPause() {
        site.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        Avisos.aoToken = null
        site.destroy()
        super.onDestroy()
    }

    @Deprecated("Volta do Android antigo.")
    override fun onBackPressed() {
        if (site.canGoBack()) site.goBack() else moveTaskToBack(true)
    }
}
