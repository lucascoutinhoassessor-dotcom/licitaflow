package br.com.licitaforce.celular

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Compras.gov.br na tela, para o cliente entrar com a conta gov.br dele. A página é a do governo: o LicitaForce
 * nunca vê a senha. Ao concluir, a página continua aberta (escondida) no serviço, e o vigia lê por ela.
 */
class PortalActivity : Activity() {
    private lateinit var caixa: FrameLayout
    private var anexado = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        val raiz = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.BLACK) }
        val barra = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(10), dp(10), dp(10)); setBackgroundColor(Color.BLACK)
        }
        val texto = TextView(this).apply {
            setText(R.string.portal_dica)
            setTextColor(Color.parseColor("#E5E7EB")); textSize = 13f
        }
        val botao = { t: Int, acao: () -> Unit -> Button(this).apply {
            setText(t); isAllCaps = false; textSize = 13f; minWidth = 0; minimumWidth = 0
            setPadding(dp(12), 0, dp(12), 0); setOnClickListener { acao() }
        } }
        val concluir = botao(R.string.concluir) { finish() }
        val recarregar = botao(R.string.recarregar) { VigiaService.instancia?.recarregarPortal() }
        barra.addView(texto, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        barra.addView(recarregar)
        barra.addView(concluir)
        caixa = FrameLayout(this)
        raiz.addView(barra, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        raiz.addView(caixa, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(raiz)
    }

    override fun onResume() {
        super.onResume()
        val s = VigiaService.instancia ?: run { finish(); return }
        val w = s.portal
        (w.parent as? ViewGroup)?.removeView(w)
        s.contextoPortal.value.baseContext = this
        caixa.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        anexado = true
        s.aoLogar = { runOnUiThread { if (!isFinishing) finish() } }
    }

    override fun onPause() {
        val s = VigiaService.instancia
        s?.aoLogar = null
        if (s != null && anexado) {
            caixa.removeView(s.portal)
            s.contextoPortal.value.baseContext = applicationContext
            anexado = false
            s.conferirLogin()
        }
        super.onPause()
    }

    @Deprecated("Volta do Android antigo.")
    override fun onBackPressed() {
        val w = VigiaService.instancia?.portal
        if (w != null && w.canGoBack()) w.goBack() else finish()
    }
}
