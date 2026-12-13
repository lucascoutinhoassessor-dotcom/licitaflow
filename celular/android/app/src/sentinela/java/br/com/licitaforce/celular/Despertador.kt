package br.com.licitaforce.celular

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock

/**
 * Despertador do vigia. Com a tela apagada o Android entra em economia (Doze), adia o relógio de 1 minuto do serviço
 * e, em várias marcas, chega a encerrar o serviço. Então, enquanto o vigia está ligado, um alarme que vale mesmo em
 * economia acorda o app a cada [INTERVALO_MS]: se o serviço morreu, ele nasce de novo; se está vivo, roda um ciclo
 * (sinal de vida no LicitaForce + leitura do portal) na hora.
 */
class Despertador : BroadcastReceiver() {
    companion object {
        /** O Android não dispara alarmes "em economia" com menos de ~9 min entre eles; 10 min fica dentro da regra. */
        private const val INTERVALO_MS = 10 * 60 * 1000L
        private const val ACAO = "br.com.licitaforce.celular.DESPERTAR"

        private fun pendente(ctx: Context): PendingIntent = PendingIntent.getBroadcast(
            ctx, 7, Intent(ctx, Despertador::class.java).setAction(ACAO),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        /** Agenda o próximo despertar (substitui o anterior). [emMs] curto serve para reerguer o serviço logo. */
        fun agendar(ctx: Context, emMs: Long = INTERVALO_MS) {
            val am = ctx.getSystemService(AlarmManager::class.java) ?: return
            val quando = SystemClock.elapsedRealtime() + emMs
            val exato = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
            runCatching {
                // O alarme exato em economia também autoriza o app a reabrir o serviço em primeiro plano (Android 12+).
                if (exato) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, quando, pendente(ctx))
                else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, quando, pendente(ctx))
            }
        }

        fun cancelar(ctx: Context) {
            runCatching { ctx.getSystemService(AlarmManager::class.java)?.cancel(pendente(ctx)) }
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACAO || !VigiaService.ligado(context)) return
        agendar(context)
        val s = VigiaService.instancia
        if (s == null) runCatching { VigiaService.iniciar(context) }
        else s.cicloAgora()
    }
}
