package br.com.licitaforce.celular

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Avisos do LicitaForce no app (Firebase Cloud Messaging): chegam com o app fechado, com o som do LicitaForce,
 * na barra de notificações e no número do ícone. O servidor manda só dados (server/pushNativo.js), os mesmos do
 * push do navegador: titulo, texto, url, tag.
 */
class Avisos : FirebaseMessagingService() {
    companion object {
        const val CANAL = "avisos_lf"
        @Volatile var token: String = ""
            private set
        /** A tela do site avisa a página quando o token chega (para ela registrar o aparelho na conta). */
        @Volatile var aoToken: ((String) -> Unit)? = null
        @Volatile var aoAviso: (() -> Unit)? = null

        /** Firebase configurado neste app (firebase.properties na compilação)? Sem ele, nada de push. */
        fun ativo(ctx: Context) = FirebaseApp.getApps(ctx).isNotEmpty()

        /** Estado local, não confirma entrega pelo Firebase. Não devolve identificador do aparelho. */
        fun estadoNoAndroid(ctx: Context): String {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            if (!nm.areNotificationsEnabled() ||
                nm.getNotificationChannel(CANAL)?.importance == NotificationManager.IMPORTANCE_NONE) return "bloqueado"
            if (!ativo(ctx)) return "indisponivel"
            return if (token.isEmpty()) "aguardando" else "permitido"
        }

        fun pedirToken(ctx: Context) {
            if (!ativo(ctx)) return
            runCatching {
                FirebaseMessaging.getInstance().token.addOnSuccessListener { t -> if (!t.isNullOrBlank()) novo(t) }
            }
        }

        private fun novo(t: String) { token = t; aoToken?.invoke(t) }

        /** Deixa na bandeja só as `n` notificações mais novas do app (o número do ícone vem delas). */
        fun ajustarBandeja(ctx: Context, n: Int) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            val ativas = runCatching { nm.activeNotifications.sortedByDescending { it.postTime } }.getOrDefault(emptyList())
            ativas.drop(n).forEach { runCatching { nm.cancel(it.tag, it.id) } }
        }

        fun criarCanal(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(Som.canal(NotificationChannel(CANAL, "Avisos do LicitaForce", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Licitações, prazos, sessões e avisos da sua conta."
            }))
            runCatching { nm.deleteNotificationChannel("avisos_licitaforce") } // canal da 1.0.0, com o som fixo
        }
    }

    override fun onNewToken(t: String) { novo(t) }

    override fun onMessageReceived(m: RemoteMessage) {
        val d = m.data
        // Leitura em outro aparelho (computador): a barra e o número do ícone seguem o sino, sem notificação nova.
        if (d["tipo"] == "sincronizar") { d["nao_lidas"]?.toIntOrNull()?.let { ajustarBandeja(this, it) }; return }
        val titulo = d["titulo"]?.trim().orEmpty()
        val texto = d["texto"]?.trim().orEmpty()
        if (titulo.isEmpty() && texto.isEmpty()) return
        criarCanal(this)
        val nm = getSystemService(NotificationManager::class.java)
        if (!nm.areNotificationsEnabled() || nm.getNotificationChannel(CANAL)?.importance == NotificationManager.IMPORTANCE_NONE) return
        // Só caminhos do próprio site: o link da notificação nunca leva para fora.
        val caminho = d["url"]?.takeIf { it.startsWith("/") && !it.startsWith("//") } ?: "/app/avisos"
        val abrir = Intent(this, SiteActivity::class.java).setData(Uri.parse("https://licitaforce.com.br$caminho"))
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val tag = d["tag"]?.take(80) ?: "licitaforce"
        val pi = PendingIntent.getActivity(this, tag.hashCode(), abrir, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(this, CANAL)
            .addExtras(android.os.Bundle().apply { d["org"]?.let { putString("lf_org", it) } })
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo.ifEmpty { "LicitaForce" })
            .setContentText(texto)
            .setStyle(Notification.BigTextStyle().bigText(texto))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        if (runCatching { nm.notify(tag, 1, n) }.isFailure) return
        aoAviso?.invoke()
        // O som que o aviso escolheu (o do master, por padrão), como no site.
        Som.tocar(this, d["som"])
    }
}
