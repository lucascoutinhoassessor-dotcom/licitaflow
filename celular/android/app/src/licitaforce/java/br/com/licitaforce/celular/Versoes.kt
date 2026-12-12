package br.com.licitaforce.celular

import android.app.Activity
import android.app.AlertDialog
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Versão nova do app LicitaForce: confere ao abrir o app (no máximo 1 vez a cada 15 min) o versoes.json publicado junto com os
 * APKs. Se o app já consegue se atualizar sem toque (Atualizador.semToque), baixa e instala sozinho quando o cliente
 * sai do app (a troca fecha o app, então nunca no meio do uso). Senão, pergunta e o Android pede a confirmação.
 */
object Versoes {
    private const val URL_VERSOES = "https://github.com/lucascoutinhoassessor-dotcom/licitaflow/releases/download/celular/versoes.json"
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
        val atual = runCatching {
            val i = tela.packageManager.getPackageInfo(tela.packageName, 0)
            if (Build.VERSION.SDK_INT >= 28) i.longVersionCode else @Suppress("DEPRECATION") i.versionCode.toLong()
        }.getOrDefault(Long.MAX_VALUE)
        Thread {
            val nova = runCatching {
                val con = (URL(URL_VERSOES).openConnection() as HttpURLConnection).apply { connectTimeout = 10_000; readTimeout = 10_000 }
                try { JSONObject(con.inputStream.bufferedReader().use { it.readText().take(10_000) }).optLong("licitaforce", 0) }
                finally { con.disconnect() }
            }.getOrDefault(0)
            if (nova <= atual) return@Thread
            if (Atualizador.semToque(tela)) { pendente = true; return@Thread }
            Handler(Looper.getMainLooper()).post {
                if (tela.isFinishing) return@post
                AlertDialog.Builder(tela)
                    .setTitle("Versão nova do LicitaForce")
                    .setMessage("Há uma versão nova do app. Quer atualizar agora?")
                    .setPositiveButton("Atualizar") { _, _ ->
                        Atualizador.iniciar(tela) { m -> Handler(Looper.getMainLooper()).post { Toast.makeText(tela.applicationContext, m, Toast.LENGTH_LONG).show() } }
                    }
                    .setNegativeButton("Depois", null)
                    .show()
            }
        }.start()
    }
}
