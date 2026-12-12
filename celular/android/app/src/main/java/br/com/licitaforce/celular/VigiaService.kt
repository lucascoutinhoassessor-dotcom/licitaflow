package br.com.licitaforce.celular

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * Serviço em primeiro plano do vigia. Guarda os dois WebViews do app, que continuam vivos com a tela apagada:
 *  - painel: https://licitaforce.com.br/celular/ (conta do LicitaForce, decide o que ler e grava no LicitaForce);
 *  - portal: o Compras.gov.br logado pelo próprio cliente (o código de leitura roda ali, com o token da página).
 * A cada minuto confere o login do portal e pede um ciclo ao painel. O token do portal nunca sai do WebView do
 * portal: só o corpo das respostas passa para o painel.
 */
class VigiaService : Service() {
    companion object {
        const val PAINEL = "https://licitaforce.com.br/celular/"
        const val PORTAL = "https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/seguro/fornecedor/compras"
        private const val CANAL_VIGIA = "vigia"
        private const val CANAL_AVISOS = "avisos"
        private const val ID_FIXA = 1
        private const val CICLO_MS = 60_000L
        private const val CODIGO_LOGADO = "(function(){try{return !!sessionStorage.getItem('accessToken')}catch(e){return false}})()"

        // O serviço é o único dono dos WebViews e apaga esta referência no onDestroy.
        @SuppressLint("StaticFieldLeak")
        @Volatile var instancia: VigiaService? = null
            private set

        fun iniciar(ctx: Context) {
            ctx.startForegroundService(Intent(ctx, VigiaService::class.java))
        }

        fun ligado(ctx: Context) = ctx.getSharedPreferences("lf", MODE_PRIVATE).getBoolean("vigia", false)

        /** Só o site do LicitaForce fala com o app. */
        fun doPainel(url: String?): Boolean {
            val u = runCatching { Uri.parse(url) }.getOrNull() ?: return false
            return u.scheme == "https" && u.host == "licitaforce.com.br"
        }

        /** O WebView do portal só navega no governo (Compras.gov.br, SERPRO e o login gov.br). */
        fun doGoverno(url: String?): Boolean {
            val u = runCatching { Uri.parse(url) }.getOrNull() ?: return false
            val h = u.host ?: return false
            return u.scheme == "https" && (h == "gov.br" || h.endsWith(".gov.br"))
        }
    }

    lateinit var painel: WebView
        private set
    lateinit var portal: WebView
        private set
    val contextoPainel = lazy { MutableContextWrapper(applicationContext) }
    val contextoPortal = lazy { MutableContextWrapper(applicationContext) }

    @Volatile var portalLogado = false
        private set
    @Volatile private var urlPainel = ""
    @Volatile private var textoStatus = "Preparando o vigia…"
    var telaAberta = false

    private val principal = Handler(Looper.getMainLooper())
    private val pendentes = ConcurrentHashMap<String, Long>()
    private var trava: PowerManager.WakeLock? = null
    private val ciclo = object : Runnable {
        override fun run() {
            conferirLogin()
            if (ligado(this@VigiaService)) {
                manterAcordado()
                painel.evaluateJavascript("window.lfCelular&&window.lfCelular.ciclo()", null)
            }
            principal.postDelayed(this, CICLO_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instancia = this
        criarCanais()
        val n = notificacaoFixa()
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_FIXA, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(ID_FIXA, n)
        criarWebViews()
        principal.postDelayed(ciclo, 5_000)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        principal.removeCallbacks(ciclo)
        soltarTrava()
        runCatching { painel.destroy() }
        runCatching { portal.destroy() }
        instancia = null
        super.onDestroy()
    }

    /** Com o vigia desligado e a tela fechada, o serviço não tem por que continuar. */
    fun talvezParar() {
        if (!telaAberta && !ligado(this)) stopSelf()
    }

    // ---------- WebViews ----------
    @SuppressLint("SetJavaScriptEnabled")
    private fun configurar(w: WebView) {
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            setGeolocationEnabled(false)
        }
    }

    private fun abrirFora(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    @SuppressLint("JavascriptInterface")
    private fun criarWebViews() {
        painel = WebView(contextoPainel.value)
        configurar(painel)
        painel.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val url = request.url.toString()
                if (doPainel(url) && request.url.path?.startsWith("/celular") == true) return false
                val aba = aoAbrirSite
                if (aba != null && MainActivity.doSite(url)) aba(url) else abrirFora(url)
                return true
            }
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) { urlPainel = url ?: "" }
            override fun onPageFinished(view: WebView, url: String?) { urlPainel = url ?: "" }
        }
        painel.addJavascriptInterface(PontePainel(), "LFNativo")
        painel.loadUrl(PAINEL)

        portal = WebView(contextoPortal.value)
        configurar(portal)
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(portal, true)
        portal.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val url = request.url.toString()
                if (doGoverno(url)) return false
                abrirFora(url)
                return true
            }
            override fun onPageFinished(view: WebView, url: String?) {
                conferirLogin()
                sairDaAreaAntiga(url)
            }
        }
        portal.addJavascriptInterface(PontePortal(), "LFPortal")
        portal.loadUrl(PORTAL)
    }

    fun conferirLogin() {
        val url = portal.url
        if (!doGoverno(url)) { mudarLogin(false); return }
        portal.evaluateJavascript(CODIGO_LOGADO) { v -> mudarLogin(v == "true") }
    }

    /**
     * Depois do login, o gov.br devolve o cliente para a área antiga do Comprasnet (a tela da faixa verde), onde o
     * vigia não lê nada. Como o desktop faz, leva o portal para "minhas compras" no Compras.gov.br novo, que já
     * aproveita a sessão. Uma vez por minuto no máximo, para nunca entrar em vaivém.
     */
    private var levouEm = 0L
    private fun sairDaAreaAntiga(url: String?) {
        val u = runCatching { Uri.parse(url) }.getOrNull() ?: return
        val host = u.host ?: return
        val caminho = u.path?.lowercase() ?: ""
        val antiga = (host == "comprasnet.gov.br" || host.endsWith(".comprasnet.gov.br")) && !caminho.contains("login")
        if (!antiga || System.currentTimeMillis() - levouEm < 60_000) return
        levouEm = System.currentTimeMillis()
        principal.postDelayed({ if (portal.url == url) portal.loadUrl(PORTAL) }, 1_500)
    }

    /** Com o app aberto, os links do LicitaForce vão para a aba do site em vez do navegador. */
    @Volatile var aoAbrirSite: ((String) -> Unit)? = null

    /** A tela do portal se fecha sozinha quando o login dá certo. */
    @Volatile var aoLogar: (() -> Unit)? = null

    private fun mudarLogin(logado: Boolean) {
        if (logado == portalLogado) return
        portalLogado = logado
        if (logado) aoLogar?.invoke()
        painel.evaluateJavascript("window.lfCelular&&window.lfCelular.portalMudou($logado)", null)
    }

    fun recarregarPortal() { portal.loadUrl(PORTAL) }

    // ---------- ponte com o painel (só a página do LicitaForce) ----------
    inner class PontePainel {
        private fun ok() = doPainel(urlPainel)

        @JavascriptInterface fun versao(): String = runCatching { packageManager.getPackageInfo(packageName, 0).versionName ?: "" }.getOrDefault("")
        @JavascriptInterface fun nomeAparelho(): String = "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}".take(80)
        @JavascriptInterface fun portalLogado(): Boolean = ok() && portalLogado
        @JavascriptInterface fun vigiaLigado(): Boolean = ligado(this@VigiaService)
        @JavascriptInterface fun bateriaLiberada(): Boolean = (getSystemService(POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(packageName)

        @JavascriptInterface fun lerPortal(id: String, codigo: String) {
            if (!ok() || !Regex("^[0-9a-f-]{36}$").matches(id) || codigo.length > 200_000) return
            pendentes[id] = System.currentTimeMillis()
            val js = "(async()=>{let r;try{r=await ($codigo)}catch(e){r=[{url:null,ok:false,status:0,erro:String(e&&e.message||e).slice(0,200)}]}" +
                "try{LFPortal.resposta(${JSONObject.quote(id)},JSON.stringify(r))}catch(e){}})();void 0"
            principal.post {
                if (!doGoverno(portal.url)) { devolver(id, "[{\"url\":null,\"ok\":false,\"status\":0,\"sessao\":false}]"); return@post }
                portal.evaluateJavascript(js, null)
            }
        }

        @JavascriptInterface fun abrirPortal() {
            if (!ok()) return
            principal.post { startActivity(Intent(this@VigiaService, PortalActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }

        @JavascriptInterface fun ligarVigia(sim: Boolean) {
            if (!ok()) return
            getSharedPreferences("lf", MODE_PRIVATE).edit().putBoolean("vigia", sim).apply()
            principal.post { if (sim) manterAcordado() else soltarTrava(); atualizarFixa() }
        }

        @JavascriptInterface fun pedirBateria() {
            if (!ok()) return
            principal.post {
                @SuppressLint("BatteryLife")
                val i = Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
                runCatching { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }
        }

        @JavascriptInterface fun status(texto: String) {
            if (!ok()) return
            textoStatus = texto.take(200)
            principal.post { atualizarFixa() }
        }

        @JavascriptInterface fun notificar(titulo: String, texto: String, tag: String) {
            if (!ok()) return
            principal.post { avisar(titulo.take(120), texto.take(600), tag.take(80)) }
        }

        @JavascriptInterface fun atualizarApp() {
            if (!ok()) return
            principal.post {
                Atualizador.iniciar(this@VigiaService) { m ->
                    principal.post { painel.evaluateJavascript("window.lfCelular&&window.lfCelular.avisoAtualizacao(${JSONObject.quote(m)})", null) }
                }
            }
        }

        @JavascriptInterface fun abrirSite(url: String) {
            if (!ok()) return
            val u = runCatching { Uri.parse(url) }.getOrNull() ?: return
            val permitido = u.scheme == "https" && (u.host == "licitaforce.com.br" || (u.host == "github.com" && u.path?.startsWith("/lucascoutinhoassessor-dotcom/licitaflow/releases/") == true))
            if (!permitido) return
            val aba = aoAbrirSite
            principal.post { if (aba != null && MainActivity.doSite(url)) aba(url) else abrirFora(url) }
        }
    }

    // ---------- ponte com o portal: só devolve respostas de pedidos feitos pelo painel ----------
    inner class PontePortal {
        @JavascriptInterface fun resposta(id: String, json: String) {
            if (pendentes.remove(id) == null || json.length > 8_000_000) return
            principal.post { devolver(id, json) }
        }
    }

    private fun devolver(id: String, json: String) {
        pendentes.remove(id)
        painel.evaluateJavascript("window.lfCelular&&window.lfCelular.respostaPortal(${JSONObject.quote(id)},${JSONObject.quote(json)})", null)
    }

    // ---------- notificações ----------
    private fun criarCanais() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CANAL_VIGIA, "Vigia do Compras.gov.br", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Mostra que o celular está acompanhando os seus pregões."
            setShowBadge(false)
        })
        nm.createNotificationChannel(NotificationChannel(CANAL_AVISOS, "Avisos do Sentinela", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Convocações, mensagens do pregoeiro, quadro informativo e itens monitorados."
        })
    }

    private fun abrirApp(): PendingIntent = PendingIntent.getActivity(
        this, 0, Intent(this, MainActivity::class.java).putExtra("vigia", true).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun notificacaoFixa(): Notification {
        val titulo = if (ligado(this)) "LicitaForce acompanhando" else "LicitaForce (vigia desligado)"
        return Notification.Builder(this, CANAL_VIGIA)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo)
            .setContentText(textoStatus)
            .setStyle(Notification.BigTextStyle().bigText(textoStatus))
            .setOngoing(true)
            .setContentIntent(abrirApp())
            .build()
    }

    private fun atualizarFixa() {
        getSystemService(NotificationManager::class.java).notify(ID_FIXA, notificacaoFixa())
    }

    private fun avisar(titulo: String, texto: String, tag: String) {
        val n = Notification.Builder(this, CANAL_AVISOS)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(Notification.BigTextStyle().bigText(texto))
            .setAutoCancel(true)
            .setContentIntent(abrirApp())
            .build()
        runCatching { getSystemService(NotificationManager::class.java).notify(tag, 0, n) }
    }

    // ---------- CPU acordada enquanto o vigia está ligado (renovada a cada ciclo) ----------
    private fun manterAcordado() {
        val t = trava ?: (getSystemService(POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LicitaForce:vigia").also { it.setReferenceCounted(false); trava = it }
        t.acquire(3 * CICLO_MS)
    }

    private fun soltarTrava() {
        trava?.let { if (it.isHeld) it.release() }
    }
}
