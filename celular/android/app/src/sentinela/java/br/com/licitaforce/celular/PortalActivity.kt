package br.com.licitaforce.celular

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView

/**
 * Compras.gov.br na tela, para o cliente entrar com a conta gov.br dele. A página é a do governo: o LicitaForce
 * nunca vê a senha. "Ver" mantém a página aberta com a sessão que o vigia está usando. No fluxo "Entrar",
 * o app segue até "minhas compras" e retorna ao painel quando o login é confirmado.
 */
class PortalActivity : Activity() {
    companion object { const val EXTRA_ENTRAR = "entrar" }

    private val entrando by lazy { intent.getBooleanExtra(EXTRA_ENTRAR, true) }
    private lateinit var caixa: FrameLayout
    private lateinit var cobertura: View
    private lateinit var roda: ProgressBar
    private lateinit var mensagem: TextView
    private lateinit var botoes: LinearLayout
    private val principal = Handler(Looper.getMainLooper())
    private var anexado = false
    private var primeira = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        caixa = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        fun botao(texto: String, principal: Boolean, aoTocar: () -> Unit) = TextView(this).apply {
            text = texto; textSize = 15f; gravity = Gravity.CENTER
            setTextColor(Color.parseColor(if (principal) "#FFFFFF" else "#E5E7EB"))
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                if (principal) setColor(Color.parseColor("#4C9BF9")) else setStroke(dp(1), Color.parseColor("#334155"))
            }
            setPadding(dp(20), dp(14), dp(20), dp(14))
            isClickable = true; isFocusable = true
            setOnClickListener { aoTocar() }
        }
        roda = ProgressBar(this)
        mensagem = TextView(this).apply {
            textSize = 16f; gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#E5E7EB")); setPadding(dp(32), dp(16), dp(32), dp(8))
        }
        botoes = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; visibility = View.GONE
            setPadding(dp(32), dp(16), dp(32), 0)
            val lp = { LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) } }
            addView(botao("Tentar de novo", true) { cobrir(true); VigiaService.instancia?.tentarDeNovo() }, lp())
            addView(botao("Ver a página", false) { VigiaService.instancia?.verPagina(); fecharCobertura() }, lp())
        }
        cobertura = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1120")); visibility = View.GONE
            isClickable = true // a página por baixo não recebe toques enquanto o app segue o caminho
            addView(roda, LinearLayout.LayoutParams(dp(48), dp(48)))
            addView(mensagem, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(botoes, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        val raiz = FrameLayout(this)
        raiz.addView(caixa, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        raiz.addView(cobertura, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(raiz)
    }

    /**
     * Tela de carregamento por cima da área antiga enquanto o app segue o caminho. Passados 75 s sem chegar (o
     * caminho tem até 3 passos de 20 s), mostra a falha com "Tentar de novo": nunca uma tela branca sem fim.
     */
    private fun cobrir(sim: Boolean) {
        principal.removeCallbacksAndMessages(null)
        if (!sim) { if (botoes.visibility != View.VISIBLE) fecharCobertura(); return }
        roda.visibility = View.VISIBLE; botoes.visibility = View.GONE
        mensagem.text = "Entrando no Compras.gov.br…"
        cobertura.visibility = View.VISIBLE
        principal.postDelayed({ falhar("O Compras.gov.br está demorando para responder.") }, 75_000)
    }

    private fun falhar(texto: String) {
        principal.removeCallbacksAndMessages(null)
        roda.visibility = View.GONE; botoes.visibility = View.VISIBLE
        mensagem.text = texto
        cobertura.visibility = View.VISIBLE
    }

    private fun fecharCobertura() {
        principal.removeCallbacksAndMessages(null)
        botoes.visibility = View.GONE
        cobertura.visibility = View.GONE
    }

    override fun onResume() {
        super.onResume()
        val s = VigiaService.instancia ?: run { finish(); return }
        anexarPortal()
        s.aoLogar = if (entrando) {
            { runOnUiThread { if (!isFinishing) finish() } }
        } else null
        // Já coberta (carregando ou com a falha à vista): não reinicia o prazo nem esconde a falha.
        s.aoPasso = { sim -> runOnUiThread { if (!isFinishing && !(sim && cobertura.visibility == View.VISIBLE)) cobrir(sim) } }
        s.aoFalha = { texto -> runOnUiThread { if (!isFinishing) falhar(texto) } }
        // "Ver" preserva a página do vigia. "Entrar" inicia uma vez, sem reiniciar após voltar do gov.br.
        if (primeira) {
            primeira = false
            if (entrando) s.recarregarPortal()
        }
    }

    override fun onPause() {
        principal.removeCallbacksAndMessages(null)
        val s = VigiaService.instancia
        s?.aoLogar = null
        s?.aoPasso = null
        s?.aoFalha = null
        if (s != null && anexado) {
            caixa.removeView(s.portal)
            s.contextoPortal.value.baseContext = applicationContext
            anexado = false
            s.abrigar()
            s.conferirLogin()
        }
        super.onPause()
    }

    /** Põe na tela a página do portal do serviço (também a recriada depois de o Android fechar as páginas). */
    fun anexarPortal() {
        val s = VigiaService.instancia ?: return
        if (isFinishing) return
        val w = s.portal
        if (w.parent === caixa) return
        (w.parent as? ViewGroup)?.removeView(w)
        s.contextoPortal.value.baseContext = this
        caixa.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        anexado = true
    }

    @Deprecated("Volta do Android antigo.")
    override fun onBackPressed() {
        val w = VigiaService.instancia?.portal
        if (w != null && w.canGoBack() && cobertura.visibility != View.VISIBLE) w.goBack() else finish()
    }
}
