package br.com.licitaforce.celular

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.Toast

/** Tela do app: mostra o painel do LicitaForce, que mora no serviço do vigia (continua vivo com a tela fechada). */
class MainActivity : Activity() {
    companion object { const val EXTRA_ATUALIZAR = "atualizar" }

    /** Aberta pela notificação "Versão nova": já começa a atualização (o Android pede um toque para confirmar). */
    private fun talvezAtualizar(i: Intent?) {
        if (i?.getBooleanExtra(EXTRA_ATUALIZAR, false) != true) return
        i.removeExtra(EXTRA_ATUALIZAR)
        Atualizador.iniciar(this) { m -> runOnUiThread { Toast.makeText(applicationContext, m, Toast.LENGTH_LONG).show() } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        talvezAtualizar(intent)
    }
    private lateinit var caixa: FrameLayout
    private val principal = Handler(Looper.getMainLooper())
    private var anexado = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        talvezAtualizar(intent)
        caixa = FrameLayout(this)
        setContentView(caixa)
        VigiaService.iniciar(this)
    }

    override fun onResume() {
        super.onResume()
        anexar()
        Preparo.conferir(this, "sentinela", "LicitaForce Sentinela")
    }

    /** O serviço pode levar um instante para nascer: tenta de novo até ele existir. */
    private fun anexar() {
        val s = VigiaService.instancia
        if (s == null) { principal.postDelayed({ if (!isFinishing) anexar() }, 150); return }
        s.telaAberta = true
        val w = s.painel
        (w.parent as? ViewGroup)?.removeView(w)
        s.contextoPainel.value.baseContext = this
        caixa.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        w.evaluateJavascript("window.lfCelular&&window.lfCelular.portalMudou(${s.portalLogado})", null)
        anexado = true
    }

    private fun soltar() {
        principal.removeCallbacksAndMessages(null)
        val s = VigiaService.instancia ?: return
        if (anexado) {
            caixa.removeView(s.painel)
            s.contextoPainel.value.baseContext = applicationContext
            anexado = false
        }
    }

    override fun onPause() {
        soltar()
        super.onPause()
    }

    override fun onDestroy() {
        soltar()
        VigiaService.instancia?.let { it.telaAberta = false; it.talvezParar() }
        super.onDestroy()
    }

    @Deprecated("Volta do Android antigo; o painel trata a própria navegação.")
    override fun onBackPressed() {
        val w = VigiaService.instancia?.painel
        if (w != null && w.canGoBack()) w.goBack() else moveTaskToBack(true)
    }
}
