package br.com.licitaforce.celular

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.net.HttpURLConnection
import java.net.URL

/**
 * Atualiza o app por ele mesmo: baixa o APK oficial (endereço fixo, não vem da página) e entrega ao instalador do
 * Android. O Android só aceita a troca se o APK novo tiver a mesma assinatura do instalado, e sempre pede um toque
 * de confirmação ao cliente (app fora da Play Store não pode se instalar em silêncio).
 */
object Atualizador {
    private const val LIMITE = 60L * 1024 * 1024
    @Volatile private var baixando = false

    /** Devolve uma mensagem curta para a tela; o download roda numa thread própria. */
    fun iniciar(ctx: Context, aviso: (String) -> Unit) {
        val app = ctx.applicationContext
        if (!app.packageManager.canRequestPackageInstalls()) {
            val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}"))
            runCatching { app.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            aviso("Permita “instalar apps desconhecidos” para o LicitaForce e toque em Atualizar de novo.")
            return
        }
        if (baixando) { aviso("Baixando a versão nova…"); return }
        baixando = true
        aviso("Baixando a versão nova…")
        Thread {
            try {
                instalar(app)
                aviso("Confirme a instalação na tela do Android.")
            } catch (e: Exception) {
                aviso("Não deu para baixar agora. Tente de novo em instantes.")
            } finally { baixando = false }
        }.start()
    }

    private fun instalar(app: Context) {
        // Cada app baixa o próprio arquivo (res/values de src/licitaforce e src/sentinela): endereço fixo no app.
        val con = (URL(app.getString(R.string.apk_url)).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20_000; readTimeout = 60_000; instanceFollowRedirects = true
        }
        try {
            if (con.responseCode != 200) error("http ${con.responseCode}")
            if (!con.url.protocol.equals("https", true)) error("sem https")
            val tam = con.contentLengthLong
            if (tam > LIMITE) error("grande demais")
            val instalador = app.packageManager.packageInstaller
            val p = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(app.packageName)
                if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
            }
            val id = instalador.createSession(p)
            instalador.openSession(id).use { s ->
                s.openWrite("app.apk", 0, if (tam > 0) tam else -1).use { out ->
                    con.inputStream.use { inp ->
                        val buf = ByteArray(64 * 1024); var total = 0L
                        while (true) {
                            val n = inp.read(buf); if (n < 0) break
                            total += n; if (total > LIMITE) error("grande demais")
                            out.write(buf, 0, n)
                        }
                    }
                    s.fsync(out)
                }
                val retorno = Intent(app, RetornoInstalacao::class.java)
                val pi = PendingIntent.getBroadcast(app, id, retorno, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                s.commit(pi.intentSender)
            }
        } finally { con.disconnect() }
    }
}

/** O instalador do Android responde aqui; quando ele pede a confirmação do cliente, abre a tela dele. */
class RetornoInstalacao : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999) != PackageInstaller.STATUS_PENDING_USER_ACTION) return
        @Suppress("DEPRECATION")
        val confirmar = (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            else intent.getParcelableExtra(Intent.EXTRA_INTENT)) ?: return
        runCatching { ctx.startActivity(confirmar.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
