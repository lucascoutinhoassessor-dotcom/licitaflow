package br.com.licitaforce.celular

import android.app.NotificationChannel
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.ToneGenerator
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Som dos avisos, igual ao do site (src/lib/somAviso.ts): cada aviso escolhe
 *   principal   = o áudio enviado pelo master em /master/som-aviso (ou, sem ele, o padrão);
 *   licitaforce = sempre o padrão (res/raw/licitaforce.mp3, o mesmo de public/sons);
 *   ping        = duas notas curtas;  silencio = nada.
 * O canal do Android não deixa trocar o som depois de criado, então o canal é sem som e o app toca o áudio
 * escolhido (no volume de notificação, e só com o celular no modo normal: no silencioso/vibrar, só vibra).
 */
object Som {
    private const val URL_PRINCIPAL = "https://licitaforce.com.br/sb/storage/v1/object/public/site/sons/aviso"
    private const val LIMITE = 1024 * 1024
    private const val VALIDADE = 30L * 60 * 1000

    /** Canal sem som próprio (o app toca), com vibração e número no ícone. */
    fun canal(canal: NotificationChannel): NotificationChannel = canal.apply {
        setSound(null, null)
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 200, 100, 200)
        setShowBadge(true)
    }

    /** Toca o som do aviso. Pode baixar o áudio do master: chame fora da thread principal. */
    fun tocar(ctx: Context, qual: String?) {
        val am = ctx.getSystemService(AudioManager::class.java)
        if (am.ringerMode != AudioManager.RINGER_MODE_NORMAL) return
        when (qual) {
            "silencio" -> return
            "ping" -> runCatching {
                val t = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80)
                t.startTone(ToneGenerator.TONE_PROP_BEEP2, 400)
                Thread { Thread.sleep(600); t.release() }.start()
            }
            "licitaforce" -> padrao(ctx)
            else -> arquivoDoMaster(ctx)?.let { tocarArquivo(ctx, it) } ?: padrao(ctx)
        }
    }

    private fun atributos() = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()

    private fun padrao(ctx: Context) {
        runCatching { MediaPlayer.create(ctx, R.raw.licitaforce, atributos(), ctx.getSystemService(AudioManager::class.java).generateAudioSessionId())
            ?.apply { setOnCompletionListener { it.release() }; start() } }
    }

    private fun tocarArquivo(ctx: Context, f: File) {
        val ok = runCatching {
            MediaPlayer().apply {
                setAudioAttributes(atributos())
                setDataSource(f.absolutePath)
                setOnCompletionListener { it.release() }
                prepare(); start()
            }
        }.isSuccess
        if (!ok) padrao(ctx)
    }

    /** Áudio do master guardado no app (renovado a cada 30 min). null quando ele não enviou nenhum. */
    private fun arquivoDoMaster(ctx: Context): File? {
        val f = File(ctx.filesDir, "som_aviso")
        val marca = File(ctx.filesDir, "som_aviso.sem")
        val agora = System.currentTimeMillis()
        if (f.exists() && agora - f.lastModified() < VALIDADE) return f
        if (marca.exists() && agora - marca.lastModified() < VALIDADE) return null
        return runCatching {
            val con = (URL("$URL_PRINCIPAL?v=${agora / VALIDADE}").openConnection() as HttpURLConnection).apply {
                connectTimeout = 5_000; readTimeout = 8_000
            }
            try {
                val tipo = con.contentType.orEmpty()
                if (con.responseCode != 200 || !tipo.startsWith("audio/")) {
                    // Sem áudio do master: vale o padrão (e não pergunta de novo por 30 min).
                    if (con.responseCode in 400..499) { f.delete(); marca.writeText("") }
                    return@runCatching if (f.exists()) f else null
                }
                val dados = con.inputStream.use { it.readNBytesCompat(LIMITE + 1) }
                if (dados.size > LIMITE) return@runCatching if (f.exists()) f else null
                File(ctx.filesDir, "som_aviso.tmp").apply { writeBytes(dados); renameTo(f) }
                marca.delete()
                f
            } finally { con.disconnect() }
        }.getOrElse { if (f.exists()) f else null }
    }

    private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (out.size() <= max) { val n = read(buf); if (n < 0) break; out.write(buf, 0, n) }
        return out.toByteArray()
    }
}
