package br.com.licitaforce.celular

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.widget.Toast

/**
 * Versão nova do app LicitaForce: confere ao abrir o app (no máximo 1 vez a cada 15 min) o versoes.json publicado junto com os
 * APKs. Se o app já consegue se atualizar sem toque (Atualizador.semToque), baixa e instala sozinho quando o cliente
 * sai do app (a troca fecha o app, então nunca no meio do uso). Senão, começa a atualização na hora e o Android só pede
 * o toque de confirmar.
 */
object Versoes {
    private const val INTERVALO = 15L * 60 * 1000
    @Volatile private var pendente = false

    /** Chamado no onStop da tela: instala a versão nova que ficou esperando, sem toque. */
    fun aoSair(tela: Activity) {
        if (!pendente || !Atualizador.semToque(tela)) return
        pendente = false
        Atualizador.iniciar(tela) { }
    }

    fun conferir(tela: Activity) {
        val prefs = tela.getSharedPreferences("lf", Activity.MODE_PRIVATE)
        val agora = System.currentTimeMillis()
        if (agora - prefs.getLong("versao_vista2", 0) < INTERVALO) return
        prefs.edit().putLong("versao_vista2", agora).apply()
        val atual = Atualizador.versaoInstalada(tela)
        Thread {
            val nova = Atualizador.versaoPublicada("licitaforce")
            if (nova <= atual) return@Thread
            if (Atualizador.semToque(tela)) { pendente = true; return@Thread }
            // Começa sozinha: baixa e entrega ao Android, que só pede o toque de confirmar (na primeira atualização).
            Handler(Looper.getMainLooper()).post {
                if (tela.isFinishing) return@post
                Atualizador.iniciar(tela) { m -> Handler(Looper.getMainLooper()).post { Toast.makeText(tela.applicationContext, m, Toast.LENGTH_LONG).show() } }
            }
        }.start()
    }
}
