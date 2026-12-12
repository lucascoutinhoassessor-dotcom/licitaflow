package br.com.licitaforce.celular

import android.app.NotificationChannel
import android.content.ContentResolver
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri

/**
 * Som do LicitaForce nas notificações (res/raw/licitaforce.mp3, o mesmo do site). No Android o som é do canal e
 * não muda depois de criado: por isso os canais com som têm nome novo (o canal antigo, sem som próprio, sai).
 */
object Som {
    fun uri(ctx: Context): Uri = Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://${ctx.packageName}/${R.raw.licitaforce}")

    fun aplicar(ctx: Context, canal: NotificationChannel): NotificationChannel = canal.apply {
        setSound(uri(ctx), AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 200, 100, 200)
        setShowBadge(true)
    }
}
