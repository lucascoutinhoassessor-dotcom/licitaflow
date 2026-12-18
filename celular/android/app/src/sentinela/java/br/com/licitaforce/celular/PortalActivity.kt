package br.com.licitaforce.celular

import android.app.Activity
import android.graphics.Color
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
    private val principal = Handler(Looper.getMainLooper())
    private var anexado = false
    private var primeira = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        caixa = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        cobertura = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1120")); visibility = View.GONE
            isClickable = true // a página por baixo não recebe toques enquanto o app segue o caminho
            addView(ProgressBar(this@PortalActivity), LinearLayout.LayoutParams(dp(48), dp(48)))
            addView(TextView(this@PortalActivity).apply {
                text = "Entrando no Compras.gov.br…"; textSize = 16f; gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#E5E7EB")); setPadding(dp(24), dp(16), dp(24), 0)
            })
        }
        val raiz = FrameLayout(this)
        raiz.addView(caixa, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        raiz.addView(cobertura, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(raiz)
    }

    /** Cobre a área antiga por no máximo 20 s; se o caminho não aparecer, mostra a página como está. */
    private fun cobrir(sim: Boolean) {
        principal.removeCallbacksAndMessages(null)
        cobertura.visibility = if (sim) View.VISIBLE else View.GONE
        if (sim) principal.postDelayed({ cobertura.visibility = View.GONE }, 20_000)
    }

    override fun onResume() {
        super.onResume()
        val s = VigiaService.instancia ?: run { finish(); return }
        anexarPortal()
        s.aoLogar = if (entrando) {
            { runOnUiThread { if (!isFinishing) finish() } }
        } else null
        s.aoPasso = { sim -> runOnUiThread { if (!isFinishing) cobrir(sim) } }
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
        if (s != null && anexado) {
            caixa.removeView(s.portal)
            s.contextoPortal.value.baseContext = applicationContext
            anexado = false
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
