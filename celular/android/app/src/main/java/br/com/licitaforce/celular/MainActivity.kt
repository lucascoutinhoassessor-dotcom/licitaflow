package br.com.licitaforce.celular

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

/**
 * O app LicitaForce: duas abas embaixo.
 *  - LicitaForce: o site inteiro (licitaforce.com.br/app), com o mesmo login.
 *  - Sentinela: o painel do vigia, que mora no serviço (continua vivo com a tela fechada).
 */
class MainActivity : Activity() {
    companion object {
        const val SITE = "https://licitaforce.com.br"
        private const val INICIO = "$SITE/app"
        private const val ESCOLHER_ARQUIVO = 7
        private const val LIMITE_ARQUIVO = 40 * 1024 * 1024

        /** Caminhos do site que abrem dentro do app (o resto, como /celular, é do painel do vigia). */
        fun doSite(url: String?): Boolean {
            val u = runCatching { Uri.parse(url) }.getOrNull() ?: return false
            return u.scheme == "https" && u.host == "licitaforce.com.br" && u.path?.startsWith("/celular") != true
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

    private lateinit var caixaPainel: FrameLayout
    private lateinit var site: WebView
    private lateinit var abaSite: TextView
    private lateinit var abaVigia: TextView
    private val principal = Handler(Looper.getMainLooper())
    private var anexado = false
    private var naAbaVigia = false
    private var escolha: ValueCallback<Array<Uri>>? = null

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val raiz = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.parseColor("#0B1120")) }
        val conteudo = FrameLayout(this)
        site = WebView(this)
        caixaPainel = FrameLayout(this).apply { visibility = View.GONE }
        conteudo.addView(site, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        conteudo.addView(caixaPainel, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val barra = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#0F172A"))
        }
        abaSite = aba("LicitaForce") { mostrar(false) }
        abaVigia = aba("Sentinela") { mostrar(true) }
        barra.addView(abaSite, LinearLayout.LayoutParams(0, dp(56), 1f))
        barra.addView(abaVigia, LinearLayout.LayoutParams(0, dp(56), 1f))

        raiz.addView(conteudo, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        raiz.addView(View(this).apply { setBackgroundColor(Color.parseColor("#1E293B")) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
        raiz.addView(barra, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        setContentView(raiz)

        configurarSite()
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        VigiaService.iniciar(this)

        val pedido = intent?.data?.toString()
        when {
            savedInstanceState != null -> site.restoreState(savedInstanceState)
            pedido != null && doSite(pedido) -> site.loadUrl(pedido)
            else -> site.loadUrl(INICIO)
        }
        mostrar(pedido?.contains("/celular") == true || intent?.getBooleanExtra("vigia", false) == true)
    }

    private fun aba(texto: String, acao: () -> Unit) = TextView(this).apply {
        text = texto; gravity = Gravity.CENTER; textSize = 14f; typeface = Typeface.DEFAULT_BOLD
        isClickable = true; isFocusable = true; setOnClickListener { acao() }
    }

    private fun mostrar(vigia: Boolean) {
        naAbaVigia = vigia
        caixaPainel.visibility = if (vigia) View.VISIBLE else View.GONE
        site.visibility = if (vigia) View.GONE else View.VISIBLE
        abaSite.setTextColor(Color.parseColor(if (vigia) "#94A3B8" else "#60A5FA"))
        abaVigia.setTextColor(Color.parseColor(if (vigia) "#34D399" else "#94A3B8"))
        if (vigia) VigiaService.instancia?.painel?.evaluateJavascript("window.lfCelular&&window.lfCelular.ciclo()", null)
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
                if (VigiaService.doPainel(url)) { mostrar(true); return true }
                abrirFora(url)
                return true
            }
            override fun onPageFinished(view: WebView, url: String?) {
                if (doSite(url)) view.evaluateJavascript(BAIXAR_BLOB, null)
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

    /** Só a página do LicitaForce grava arquivo, e só em Downloads. */
    inner class PonteSite {
        @JavascriptInterface fun salvar(nome: String, mime: String, base64: String) {
            principal.post {
                if (!doSite(site.url)) return@post
                val ok = runCatching { gravar(nome, mime, base64) }.getOrDefault(false)
                Toast.makeText(this@MainActivity, if (ok) "Salvo em Downloads: ${limpo(nome)}" else "Não deu para salvar o arquivo.", Toast.LENGTH_LONG).show()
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
        if (pedido != null && doSite(pedido)) { site.loadUrl(pedido); mostrar(false) }
        else if (pedido?.contains("/celular") == true || intent.getBooleanExtra("vigia", false)) mostrar(true)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        site.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        site.onResume()
        anexar()
    }

    /** O serviço pode levar um instante para nascer: tenta de novo até ele existir. */
    private fun anexar() {
        val s = VigiaService.instancia
        if (s == null) { principal.postDelayed({ if (!isFinishing) anexar() }, 150); return }
        s.telaAberta = true
        s.aoAbrirSite = { url -> principal.post { if (!isFinishing) { site.loadUrl(url); mostrar(false) } } }
        val w = s.painel
        (w.parent as? ViewGroup)?.removeView(w)
        s.contextoPainel.value.baseContext = this
        caixaPainel.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        w.evaluateJavascript("window.lfCelular&&window.lfCelular.portalMudou(${s.portalLogado})", null)
        anexado = true
    }

    private fun soltar() {
        principal.removeCallbacksAndMessages(null)
        val s = VigiaService.instancia ?: return
        s.aoAbrirSite = null
        if (anexado) {
            caixaPainel.removeView(s.painel)
            s.contextoPainel.value.baseContext = applicationContext
            anexado = false
        }
    }

    override fun onPause() {
        soltar()
        site.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        soltar()
        VigiaService.instancia?.let { it.telaAberta = false; it.talvezParar() }
        (site.parent as? ViewGroup)?.removeView(site)
        site.destroy()
        super.onDestroy()
    }

    @Deprecated("Volta do Android antigo.")
    override fun onBackPressed() {
        val w = if (naAbaVigia) VigiaService.instancia?.painel else site
        when {
            w != null && w.canGoBack() -> w.goBack()
            naAbaVigia -> mostrar(false)
            else -> moveTaskToBack(true)
        }
    }
}
