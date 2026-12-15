package br.com.licitaforce.celular

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import org.json.JSONObject

/** Resumo silencioso da contagem confirmada pela mesma central que alimenta o sino. */
internal object SincroniaDoSino {
    private const val CANAL = "lf_sino_v1"
    private val uuid = Regex("^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$")

    @Synchronized fun atualizar(ctx: Context, json: String, abrir: PendingIntent): Boolean = runCatching {
        if (json.length > 16_000) return@runCatching false
        val d = JSONObject(json)
        val org = d.getString("org")
        val usuario = d.getString("usuario")
        val n = d.getInt("naoLidas")
        val consultado = d.getLong("consultadoEm")
        if (!uuid.matches(org) || !uuid.matches(usuario) || n !in 0..999_999 || consultado <= 0) return@runCatching false
        val memoria = ctx.getSharedPreferences("lf-sino", Context.MODE_PRIVATE)
        val chave = "$usuario:$org"
        if (consultado < memoria.getLong(chave, 0)) return@runCatching false
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (!nm.areNotificationsEnabled()) return@runCatching false
        val anterior = memoria.getString("usuario", null)
        if (anterior != null && anterior != usuario) limpar(ctx)
        nm.createNotificationChannel(NotificationChannel(CANAL, "Contador do sino", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Avisos não lidos, sem repetir sons antigos."
            setSound(null, null); enableVibration(false); setShowBadge(true)
        })
        if (nm.getNotificationChannel(CANAL)?.importance == NotificationManager.IMPORTANCE_NONE) return@runCatching false
        val ativas = nm.activeNotifications.map { AvisoNaBarra(it.tag, it.id, it.notification.extras.getString("lf_org"), it.postTime, it.notification.flags and Notification.FLAG_ONGOING_EVENT != 0) }
        val anteriores = substituiveisDoSino(ativas, org, d.optBoolean("orgUnica"), consultado)
        val tag = "lf-sino-$org"
        if (n == 0) nm.cancel(tag, 2)
        else {
            val extras = android.os.Bundle().apply { putString("lf_org", org); putString("lf_usuario", usuario) }
            val texto = "$n ${if (n == 1) "aviso não lido" else "avisos não lidos"}. Abra o sino para conferir."
            nm.notify(tag, 2, Notification.Builder(ctx, CANAL)
                .setSmallIcon(R.drawable.ic_notificacao).setContentTitle("LicitaForce · Notificações")
                .setSubText(d.optString("nome").take(80)).setContentText(texto).setNumber(n)
                .setContentIntent(abrir).setOnlyAlertOnce(true).setAutoCancel(false).addExtras(extras).build())
        }
        // Primeiro confirma o resumo; somente depois remove as cópias que ele substitui.
        anteriores.forEach { nm.cancel(it.tag, it.id) }
        memoria.edit().putString("usuario", usuario).putLong(chave, consultado).apply()
        true
    }.getOrDefault(false)

    @Synchronized fun limpar(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        runCatching { nm.activeNotifications }.getOrDefault(emptyArray()).forEach {
            if (it.notification.flags and Notification.FLAG_ONGOING_EVENT == 0 && it.tag !in setOf("lf-portal", "lf-versao")) runCatching { nm.cancel(it.tag, it.id) }
        }
        ctx.getSharedPreferences("lf-sino", Context.MODE_PRIVATE).edit().clear().apply()
    }
}
