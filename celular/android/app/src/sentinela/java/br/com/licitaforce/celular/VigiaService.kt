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
import android.os.SystemClock
import android.webkit.CookieManager
import android.os.Message
import android.graphics.PixelFormat
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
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
        /** Entrada oficial do login do fornecedor (a mesma do Pregão ao Vivo no computador). */
        const val ENTRADA = "https://www.comprasnet.gov.br/seguro/loginPortal.asp"

        /**
         * Na área de trabalho antiga (a tela da faixa verde, intro.htm com quadros), acha o caminho para o Compras.gov.br
         * novo. O menu dela não tem links: é montado por JavaScript a partir de variáveis (Menu2_1 = "Licitação e
         * Dispensa (novo)", "/assinadas/dispensa_eletronica.asp"). Abrir esse endereço no quadro principal faz o próprio
         * portal passar a sessão para o Compras.gov.br novo (visto no emulador em 18/12/2026). Devolve:
         *  - "" quando a página não é a área de trabalho (login, escolha da empresa);
         *  - o endereço de um link de "iniciar sessão" do portal novo, quando houver (abre aqui);
         *  - "clicou" quando abriu o item do menu no quadro principal;
         *  - "sem-caminho" quando é a área de trabalho, mas o item não foi achado.
         */
        private const val CODIGO_IR_PARA_COMPRAS = """(function(){var docs=[];(function juntar(d){if(!d)return;docs.push(d);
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
try{if(quadro){quadro.contentWindow.location.href=url}else{location.href=url}return 'clicou'}catch(e){return 'sem-caminho'}})()"""
        private const val CANAL_VIGIA = "vigia"
        internal const val CANAL_AVISOS = "avisos_lf"
        private const val CANAL_ESTADO = "estado_vigia"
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
    private val saudePainel = SaudePainel(SystemClock.elapsedRealtime())
    @Volatile private var ultimoCicloEm = 0L
    @Volatile private var ultimoSinalEm = 0L
    private val recuperacaoRenderizador = RecuperacaoRenderizador()
    /** Entre a queda do renderizador e a recriação, os WebViews antigos estão destruídos: o ciclo espera. */
    @Volatile private var paginasProntas = false
    private val ciclo = object : Runnable {
        override fun run() {
            try {
                if (!paginasProntas) return
                val ativo = ligado(this@VigiaService)
                if (ativo) manterAcordado()
                ultimoCicloEm = System.currentTimeMillis()
                if (saudePainel.recuperar(SystemClock.elapsedRealtime(), ativo, painel.parent != null)) {
                    // Mantém o WebView do portal e a sessão gov.br. Apenas o painel é recarregado.
                    textoStatus = "Reconectando o painel: o último sinal não foi confirmado pelo LicitaForce."
                    atualizarFixa()
                    painel.reload()
                }
                conferirLogin()
                conferirVersao()
                if (ativo) painel.evaluateJavascript("window.lfCelular&&window.lfCelular.ciclo()", null)
            } catch (_: Exception) {
                textoStatus = "O ciclo do vigia não foi concluído. Tentando novamente."
                runCatching { atualizarFixa() }
            } finally {
                principal.postDelayed(this, CICLO_MS)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instancia = this
        criarCanais()
        migrarAvisosOperacionais()
        val n = notificacaoFixa()
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_FIXA, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(ID_FIXA, n)
        // Só na versão de teste (debuggable): permite inspecionar as páginas pelo cabo (chrome://inspect).
        if (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        criarWebViews()
        principal.postDelayed(ciclo, 5_000)
        if (ligado(this)) { manterAcordado(); Despertador.agendar(this) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (ligado(this)) { manterAcordado(); cicloAgora() }
        return START_STICKY
    }

    /**
     * O cliente tirou o app da lista de recentes: várias marcas encerram o serviço junto. Com o vigia ligado,
     * o despertador reabre o serviço em 1 minuto.
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (ligado(this)) Despertador.agendar(this, 60_000L)
        super.onTaskRemoved(rootIntent)
    }

    /** Ciclo fora do relógio (despertador em economia de bateria): sinal de vida e leitura na hora. */
    fun cicloAgora() {
        principal.post {
            principal.removeCallbacks(ciclo)
            ciclo.run()
        }
    }

    override fun onDestroy() {
        principal.removeCallbacks(ciclo)
        principal.removeCallbacks(recriarPaginas)
        soltarTrava()
        desfazerAbrigo()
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
        // Sem janela (tela apagada ou app fechado), o WebView rebaixa por padrão o processo que roda as páginas para
        // "em cache": o Android congela esse processo ou o encerra para liberar memória, e o painel para de mandar o
        // sinal mesmo com o serviço vivo e a bateria liberada. Mantém o renderizador com a prioridade do serviço em
        // primeiro plano também sem janela.
        w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
    }

    private fun abrirFora(url: String) {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    @SuppressLint("JavascriptInterface")
    private fun criarWebViews() {
        painel = WebViewVigia(contextoPainel.value)
        configurar(painel)
        painel.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val url = request.url.toString()
                if (doPainel(url) && request.url.path?.startsWith("/celular") == true) return false
                abrirFora(url)
                return true
            }
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) { urlPainel = url ?: "" }
            override fun onPageFinished(view: WebView, url: String?) { urlPainel = url ?: "" }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = renderizadorCaiu(view)
        }
        painel.addJavascriptInterface(PontePainel(), "LFNativo")
        painel.loadUrl(PAINEL)

        portal = WebViewVigia(contextoPortal.value)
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
                seguirCaminho(url)
            }
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (url != erroUrl) erroUrl = null
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                erroUrl = request.url.toString()
                trilha.anotar("erro${error.errorCode}", request.url.toString(), System.currentTimeMillis())
                aoFalha?.invoke("Sem resposta do Compras.gov.br. Confira a internet do celular e toque em \"Tentar de novo\".")
            }
            // O Compras.gov.br novo troca de tela sem recarregar a página (ex.: "acesso não autorizado").
            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                conferirLogin()
                seguirCaminho(url)
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = renderizadorCaiu(view)
        }
        // A área antiga abre o Compras.gov.br novo numa janela nova ("Você está sendo redirecionado ao módulo…").
        // Sem isto a janela era bloqueada e a tela ficava parada ali.
        portal.settings.setSupportMultipleWindows(true)
        // A área antiga do Comprasnet tem layout fixo de computador: com a fonte grande do celular os nomes se
        // sobrepõem. Mostra a página inteira na largura da tela, com a fonte no tamanho dela e zoom de pinça.
        portal.settings.textZoom = 100
        portal.settings.useWideViewPort = true
        portal.settings.loadWithOverviewMode = true
        portal.settings.setSupportZoom(true)
        portal.settings.builtInZoomControls = true
        portal.settings.displayZoomControls = false
        portal.settings.javaScriptCanOpenWindowsAutomatically = true
        portal.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                val filha = criarJanelaFilha()
                (resultMsg.obj as? WebView.WebViewTransport ?: return false).webView = filha
                resultMsg.sendToTarget()
                return true
            }
        }
        portal.addJavascriptInterface(PontePortal(), "LFPortal")
        portal.loadUrl(ENTRADA)
        paginasProntas = true
        abrigar()
    }

    /**
     * Sem janela, o WebView dá a página como escondida e o Chromium a congela uns 5 minutos depois (o sinal e a
     * leitura param até a página ser recarregada; o celular ficava "sem sinal" no site com o app fechado, mesmo de
     * tela ligada). Enquanto nenhuma tela do app mostra o painel ou o portal, eles ficam numa janela de 1 pixel,
     * transparente e sem toque, por cima dos outros apps (permissão "Aparecer sobre outros apps"). As telas do app
     * tiram as páginas daqui ao abrir e as devolvem ao fechar. Sem a permissão, fica como antes.
     */
    private var abrigo: FrameLayout? = null

    fun abrigar() {
        principal.post {
            if (!paginasProntas) return@post
            val soltas = listOf(painel, portal).filter { it.parent == null }
            if (soltas.isEmpty() || !Settings.canDrawOverlays(this)) return@post
            val caixa = abrigo ?: criarAbrigo() ?: return@post
            val tela = resources.displayMetrics
            for (w in soltas) runCatching { caixa.addView(w, FrameLayout.LayoutParams(tela.widthPixels, tela.heightPixels)) }
        }
    }

    private fun criarAbrigo(): FrameLayout? = runCatching {
        val caixa = FrameLayout(this)
        val p = WindowManager.LayoutParams(
            1, 1, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP or Gravity.START; alpha = 0f; title = "LicitaForce vigia" }
        (getSystemService(WINDOW_SERVICE) as WindowManager).addView(caixa, p)
        abrigo = caixa
        caixa
    }.getOrNull()

    private fun desfazerAbrigo() {
        val caixa = abrigo ?: return
        abrigo = null
        caixa.removeAllViews()
        runCatching { (getSystemService(WINDOW_SERVICE) as WindowManager).removeView(caixa) }
    }

    /**
     * O Android encerrou o processo que roda as páginas (falta de memória ou falha). Sem tratar isto, o Android fecha
     * o app inteiro: o serviço some e o vigia fica sem sinal até o despertador (10 min) ou o cliente abrir o app. Aqui
     * o serviço continua vivo e recria o painel e o portal (as duas páginas dividem o mesmo processo). A sessão do
     * Compras.gov.br morava na página e se perde; o painel avisa o cliente para entrar de novo, como após reiniciar.
     */
    private fun renderizadorCaiu(view: WebView): Boolean {
        principal.post {
            if (view !== painel && view !== portal) { runCatching { view.destroy() }; return@post } // página já recriada
            if (!paginasProntas) return@post
            paginasProntas = false
            portalLogado = false
            pendentes.clear()
            for (f in filhas.toList()) runCatching { f.destroy() }
            filhas.clear()
            for (w in listOf(painel, portal)) {
                (w.parent as? ViewGroup)?.removeView(w)
                runCatching { w.destroy() }
            }
            val espera = recuperacaoRenderizador.queda(SystemClock.elapsedRealtime())
            textoStatus = "O Android fechou as páginas do vigia. Reabrindo…"
            runCatching { atualizarFixa() }
            principal.removeCallbacks(recriarPaginas)
            principal.postDelayed(recriarPaginas, espera)
        }
        return true
    }

    private val recriarPaginas = Runnable {
        if (paginasProntas) return@Runnable
        criarWebViews()
        // Telas abertas recebem as páginas novas; fechadas, recebem ao voltar (onResume).
        (contextoPainel.value.baseContext as? MainActivity)?.anexar()
        (contextoPortal.value.baseContext as? PortalActivity)?.anexarPortal()
        cicloAgora()
    }

    /**
     * Janela nova aberta pelo portal: fica invisível, passa pelas páginas intermediárias do Comprasnet e, quando
     * chega ao Compras.gov.br novo (ou ao login gov.br), leva o endereço para a tela do portal e some. Outras páginas do
     * governo abertas em janela (ex.: o aviso do SICAF depois de escolher a empresa) não tomam o lugar do portal: ficam
     * invisíveis e somem. Endereço de fora do governo abre no navegador. Várias janelas podem estar abertas ao mesmo
     * tempo (a do SICAF não derruba a do caminho para o Compras). Cada uma some sozinha em 30 s.
     */
    private val filhas = mutableSetOf<WebView>()

    @SuppressLint("SetJavaScriptEnabled")
    private fun criarJanelaFilha(): WebView {
        val filha = WebViewVigia(contextoPortal.value)
        configurar(filha)
        CookieManager.getInstance().setAcceptThirdPartyCookies(filha, true)
        filhas.add(filha)
        var feita = false
        fun encerrar() {
            principal.post { filhas.remove(filha); runCatching { filha.stopLoading(); filha.destroy() } }
        }
        fun levar(url: String): Boolean {
            if (feita) return true
            trilha.anotar("janela", url, System.currentTimeMillis())
            val host = runCatching { Uri.parse(url) }.getOrNull()?.host ?: ""
            if (!doGoverno(url)) {
                if (url.startsWith("https://") || url.startsWith("http://")) { feita = true; abrirFora(url); encerrar(); return true }
                return false // about:blank e afins: deixa seguir
            }
            if (host.endsWith("estaleiro.serpro.gov.br") || host == "acesso.gov.br" || host.endsWith(".acesso.gov.br")) {
                feita = true
                portal.loadUrl(url)
                encerrar()
                return true
            }
            return false // intermediária do Comprasnet ou outro sistema (SICAF): continua invisível
        }
        filha.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.isForMainFrame && levar(request.url.toString())
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (url != null && levar(url)) view.stopLoading()
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = renderizadorCaiu(view)
        }
        filha.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView) { if (!feita) { feita = true; encerrar() } }
        }
        principal.postDelayed({ if (!feita) { feita = true; encerrar() } }, 30_000)
        return filha
    }

    fun conferirLogin() {
        if (!paginasProntas) return
        val url = portal.url
        if (!doGoverno(url)) { mudarLogin(false); return }
        portal.evaluateJavascript(CODIGO_LOGADO) { v -> mudarLogin(v == "true") }
    }

    /**
     * O cliente só faz o login do gov.br e escolhe a empresa; o resto do caminho é do app:
     *  - área de trabalho antiga do Comprasnet (faixa verde), reconhecida pelo conteúdo e não pelo endereço (ela pode
     *    continuar no endereço do login): segue o link do próprio portal para o Compras.gov.br novo (CaminhoPortal);
     *  - "acesso não autorizado"/"sessão encerrada" do portal novo: volta para a entrada do login.
     * A tela do portal mostra "Entrando…" enquanto isso e, se o caminho não sair, a falha com "Tentar de novo".
     */
    private val caminho = CaminhoPortal()
    private val trilha = TrilhaPortal()
    private var semSessaoEm = 0L
    /** Voltas seguidas a "acesso não autorizado" (zera no login e quando o cliente pede para entrar de novo). */
    private var semSessaoVoltas = 0
    /** Endereço da última página principal que não carregou (sem internet etc.): "Tentar de novo" o recarrega. */
    @Volatile private var erroUrl: String? = null
    private var conferenciaMarcada: Runnable? = null
    /** true: tela de carregamento por cima; false: a página fica à vista (login, escolha da empresa). */
    @Volatile var aoPasso: ((Boolean) -> Unit)? = null
    /** O caminho não saiu ou a página não carregou: a tela do portal mostra a mensagem e "Tentar de novo". */
    @Volatile var aoFalha: ((String) -> Unit)? = null

    private fun comprasnet(host: String) = host == "comprasnet.gov.br" || host.endsWith(".comprasnet.gov.br")

    private fun seguirCaminho(url: String?) {
        trilha.anotar("pagina", url, System.currentTimeMillis())
        val u = runCatching { Uri.parse(url) }.getOrNull() ?: return
        val host = u.host ?: return
        val rota = (u.path ?: "") + "#" + (u.fragment ?: "")
        if (host.endsWith("estaleiro.serpro.gov.br") && Regex("acesso-nao-autorizado|sessao-encerrada").containsMatchIn(rota)) {
            val agora = System.currentTimeMillis()
            if (agora - semSessaoEm < 20_000) return // nunca em vaivém com o login
            // A área antiga só passa a sessão ao Compras.gov.br novo uma vez por login: se ela já levou de volta a
            // "acesso não autorizado", repetir o caminho é um laço (visto em 18/12: compras → não autorizado →
            // loginPortal → intro → compras a cada 2 s). Depois de 2 voltas em 10 min, para e pede o login ao cliente.
            semSessaoVoltas = if (agora - semSessaoEm < 10 * 60_000) semSessaoVoltas + 1 else 1
            semSessaoEm = agora
            if (semSessaoVoltas > 2) {
                trilha.anotar("parou", url, agora)
                caminho.pausar()
                aoPasso?.invoke(false)
                aoFalha?.invoke("O Compras.gov.br pediu um login novo. Toque em \"Validar conexão\" e entre com a sua conta gov.br.")
                return
            }
            aoPasso?.invoke(true)
            portal.loadUrl(ENTRADA)
            return
        }
        if (!comprasnet(host)) { aoPasso?.invoke(false); return }
        // A área antiga monta o menu depois de carregar: espera um pouco antes de procurar o caminho.
        conferirArea(url!!, 1_200)
    }

    private fun conferirArea(url: String, emMs: Long) {
        conferenciaMarcada?.let { principal.removeCallbacks(it) }
        val r = Runnable {
            conferenciaMarcada = null
            if (!paginasProntas || portal.url != url) return@Runnable
            portal.evaluateJavascript(CODIGO_IR_PARA_COMPRAS) { v ->
                if (!paginasProntas || portal.url != url) return@evaluateJavascript
                val achado = runCatching { org.json.JSONTokener(v).nextValue() as? String }.getOrNull() ?: ""
                when (val p = caminho.resultado(url, achado, SystemClock.elapsedRealtime())) {
                    is CaminhoPortal.Passo.Aguardar -> { aoPasso?.invoke(false); conferirArea(url, p.emMs) }
                    is CaminhoPortal.Passo.Seguindo -> { aoPasso?.invoke(true); conferirArea(url, p.emMs) }
                    is CaminhoPortal.Passo.Abrir -> {
                        aoPasso?.invoke(true)
                        if (doGoverno(p.url)) { trilha.anotar("abrir", p.url, System.currentTimeMillis()); portal.loadUrl(p.url) }
                        conferirArea(url, 20_500)
                    }
                    CaminhoPortal.Passo.Clicar -> { aoPasso?.invoke(true); trilha.anotar("clicou", url, System.currentTimeMillis()); conferirArea(url, 20_500) }
                    CaminhoPortal.Passo.Falha -> {
                        trilha.anotar("falha", url, System.currentTimeMillis())
                        aoFalha?.invoke("O Compras.gov.br não abriu a área de compras. Toque em \"Tentar de novo\" ou veja a página como está.")
                    }
                    CaminhoPortal.Passo.Nada -> Unit
                }
            }
        }
        conferenciaMarcada = r
        principal.postDelayed(r, emMs)
    }

    /** "Tentar de novo" da tela do portal: na área antiga refaz o caminho; fora dela, recarrega a página. */
    fun tentarDeNovo() {
        if (!paginasProntas) return
        caminho.reiniciar()
        semSessaoVoltas = 0
        erroUrl?.let { erroUrl = null; portal.loadUrl(it); return }
        val url = portal.url
        val host = runCatching { Uri.parse(url).host }.getOrNull() ?: ""
        if (url != null && comprasnet(host)) conferirArea(url, 0) else portal.reload()
    }

    /** "Ver a página": o app para de navegar sozinho até um novo login ou "Tentar de novo". */
    fun verPagina() { caminho.pausar() }

    /** A tela do portal se fecha sozinha quando o login dá certo. */
    @Volatile var aoLogar: (() -> Unit)? = null

    private fun mudarLogin(logado: Boolean) {
        if (logado == portalLogado) return
        portalLogado = logado
        if (logado) {
            semSessaoVoltas = 0
            caminho.reiniciar()
            // Login de volta: o aviso de "login caiu" já não vale; some da barra e do ícone.
            runCatching { getSystemService(NotificationManager::class.java).cancel("lf-portal", 0) }
            aoLogar?.invoke()
        }
        painel.evaluateJavascript("window.lfCelular&&window.lfCelular.portalMudou($logado)", null)
    }

    fun recarregarPortal() { semSessaoEm = 0; semSessaoVoltas = 0; caminho.reiniciar(); portal.loadUrl(ENTRADA) }

    // ---------- ponte com o painel (só a página do LicitaForce) ----------
    inner class PontePainel {
        private fun ok() = doPainel(urlPainel)

        @JavascriptInterface fun versao(): String = runCatching { packageManager.getPackageInfo(packageName, 0).versionName ?: "" }.getOrDefault("")
        @JavascriptInterface fun nomeAparelho(): String = "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}".take(80)
        @JavascriptInterface fun portalLogado(): Boolean = ok() && portalLogado
        @JavascriptInterface fun vigiaLigado(): Boolean = ligado(this@VigiaService)
        @JavascriptInterface fun sincronizarAvisos(json: String): Boolean = ok() && SincroniaDoSino.atualizar(this@VigiaService, json, abrirApp())
        @JavascriptInterface fun limparAvisos() { if (ok()) SincroniaDoSino.limpar(this@VigiaService) }
        @JavascriptInterface fun sinalConfirmado() {
            if (!ok()) return
            principal.post {
                saudePainel.confirmar(SystemClock.elapsedRealtime())
                ultimoSinalEm = System.currentTimeMillis()
            }
        }
        @JavascriptInterface fun diagnosticoVigia(): String = if (!ok()) "{}" else JSONObject()
            .put("ciclo_nativo_em", ultimoCicloEm)
            .put("sinal_confirmado_em", ultimoSinalEm)
            .put("recuperacoes_painel", saudePainel.recuperacoes)
            .put("quedas_renderizador", recuperacaoRenderizador.quedas)
            .put("portal_trilha", org.json.JSONArray(trilha.lista()))
            .put("tela_interativa", (getSystemService(POWER_SERVICE) as PowerManager).isInteractive)
            .toString()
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

        @JavascriptInterface fun abrirPortal() = mostrarPortal(null)

        @JavascriptInterface fun abrirPortalModo(entrar: Boolean) = mostrarPortal(entrar)

        private fun mostrarPortal(entrar: Boolean?) {
            if (!ok()) return
            principal.post {
                if (!ok()) return@post
                (contextoPainel.value.baseContext as? MainActivity)?.mostrarPortal(entrar ?: !portalLogado)
            }
        }

        @JavascriptInterface fun ligarVigia(sim: Boolean) {
            if (!ok()) return
            getSharedPreferences("lf", MODE_PRIVATE).edit().putBoolean("vigia", sim).apply()
            if (sim) Despertador.agendar(this@VigiaService) else Despertador.cancelar(this@VigiaService)
            principal.post { if (sim) manterAcordado() else soltarTrava(); atualizarFixa() }
        }

        @JavascriptInterface fun pedirBateria() {
            solicitarAjuste("bateria")
        }

        /** Ajustes do Android para o vigia viver em segundo plano (JSON: notificacoes, bateria, sobrepor, inicio, marca). */
        @JavascriptInterface fun permissoes(): String = if (ok()) Ajustes.estado(this@VigiaService) else "{}"

        /** Ponte antiga usada pelo painel em cache. */
        @JavascriptInterface fun abrirAjuste(qual: String) {
            solicitarAjuste(qual)
        }

        @JavascriptInterface fun solicitarAjuste(qual: String) {
            if (!ok() || qual !in setOf("notificacoes", "notificacoes-config", "canal", "bateria", "sobrepor", "detalhes")) return
            principal.post {
                if (!ok()) return@post
                val tela = contextoPainel.value.baseContext as? MainActivity
                val abriu = tela?.solicitarAjuste(qual) == true
                painel.evaluateJavascript("window.lfCelular?.resultadoAjuste?.(${JSONObject.quote(qual)},$abriu)", null)
            }
        }

        /** Com o app LicitaForce no celular, o sino chega por ele; sem ele, o Sentinela repassa os avisos. */
        @JavascriptInterface fun temAppLicitaforce(): Boolean = ok() && Ajustes.temAppLicitaforce(this@VigiaService)

        @JavascriptInterface fun status(texto: String) {
            if (!ok()) return
            textoStatus = texto.take(200)
            principal.post { atualizarFixa() }
        }

        @JavascriptInterface fun notificar(titulo: String, texto: String, tag: String): Boolean {
            if (!ok()) return false
            return avisar(titulo.take(120), texto.take(600), tag.take(80))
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
            // Com o app LicitaForce instalado, o Android abre o link nele; sem ele, no navegador.
            principal.post { abrirFora(url) }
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
        nm.createNotificationChannel(Som.canal(NotificationChannel(CANAL_AVISOS, "Avisos do Sentinela", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Convocações, mensagens do pregoeiro, quadro informativo e itens monitorados."
        }))
        nm.createNotificationChannel(Som.canal(NotificationChannel(CANAL_ESTADO, "Estado e atualização do Vigia", NotificationManager.IMPORTANCE_HIGH)).apply {
            description = "Login do portal e atualização do app; não entram no contador do sino."
            setShowBadge(false)
        })
        for (antigo in listOf("avisos", "avisos_som")) runCatching { nm.deleteNotificationChannel(antigo) } // canais da 1.x
    }

    private fun abrirApp(): PendingIntent = PendingIntent.getActivity(
        this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun notificacaoFixa(): Notification {
        val vigiando = ligado(this)
        val titulo = if (vigiando) "LicitaForce acompanhando" else "LicitaForce (vigia desligado)"
        // Com a bateria restrita o Android para o vigia com a tela apagada: a notificação fixa diz o que fazer.
        val texto = if (vigiando && !Ajustes.bateria(this)) "Bateria com restrição: o Android pode parar o vigia com a tela apagada. Toque e conclua \"Configurar o celular\"."
            else textoStatus
        return Notification.Builder(this, CANAL_VIGIA)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(Notification.BigTextStyle().bigText(texto))
            .setOngoing(true)
            .setContentIntent(abrirApp())
            .build()
    }

    private fun atualizarFixa() {
        getSystemService(NotificationManager::class.java).notify(ID_FIXA, notificacaoFixa())
    }

    /** Preserva alertas do portal, mas tira login e atualização da contagem de avisos não lidos. */
    private fun migrarAvisosOperacionais() {
        val nm = getSystemService(NotificationManager::class.java)
        runCatching {
            for (a in nm.activeNotifications) {
                val t = a.tag ?: continue
                if (t in setOf("lf-portal", "lf-versao") && a.notification.channelId == CANAL_AVISOS)
                    nm.notify(t, a.id, Notification.Builder.recoverBuilder(this, a.notification).setChannelId(CANAL_ESTADO).setOnlyAlertOnce(true).build())
            }
        }
    }

    // ---------- versão nova do Sentinela ----------
    private var versaoConferidaEm = 0L

    /**
     * A cada 3 h confere o versoes.json. Quando o app já se instala sem toque (Android 12+, da segunda atualização em
     * diante), atualiza sozinho: o Android reinicia o app e o vigia volta (Inicio, MY_PACKAGE_REPLACED). Senão mostra
     * uma notificação: um toque abre o app e começa a atualização.
     */
    private fun conferirVersao() {
        val agora = System.currentTimeMillis()
        if (agora - versaoConferidaEm < 3 * 60 * 60 * 1000L) return
        versaoConferidaEm = agora
        Thread {
            if (Atualizador.versaoPublicada("sentinela") <= Atualizador.versaoInstalada(this)) return@Thread
            if (Atualizador.semToque(this)) { Atualizador.iniciar(this) { }; return@Thread }
            val abrir = PendingIntent.getActivity(this, 1,
                Intent(this, MainActivity::class.java).putExtra(MainActivity.EXTRA_ATUALIZAR, true).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val n = Notification.Builder(this, CANAL_ESTADO)
                .setSmallIcon(R.drawable.ic_notificacao)
                .setContentTitle("Versão nova do LicitaForce Sentinela")
                .setContentText("Toque para atualizar.")
                .setAutoCancel(true)
                .setContentIntent(abrir)
                .build()
            runCatching { getSystemService(NotificationManager::class.java).notify("lf-versao", 0, n) }
        }.start()
    }

    private fun avisar(titulo: String, texto: String, tag: String): Boolean {
        val nm = getSystemService(NotificationManager::class.java)
        val canal = if (tag in setOf("lf-portal", "lf-versao")) CANAL_ESTADO else CANAL_AVISOS
        if (!nm.areNotificationsEnabled() || nm.getNotificationChannel(canal)?.importance == NotificationManager.IMPORTANCE_NONE) return false
        val n = Notification.Builder(this, canal)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(Notification.BigTextStyle().bigText(texto))
            .setAutoCancel(true)
            .setContentIntent(abrirApp())
            .build()
        if (runCatching { nm.notify(tag, 0, n) }.isFailure) return false
        // O som principal do LicitaForce (o áudio do master); baixa fora da thread principal.
        Thread { Som.tocar(this, "principal") }.start()
        return true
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
