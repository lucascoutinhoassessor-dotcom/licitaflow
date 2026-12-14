package br.com.licitaforce.celular

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import org.json.JSONObject

/**
 * O que o Android precisa liberar para o vigia continuar vivo com a tela apagada e o app fechado.
 * A tela "Configurar o celular" do painel lê [estado] e abre cada ajuste com [abrir].
 *
 *  - notificacoes: sem elas o Android esconde o serviço e os avisos;
 *  - bateria: fora da economia de bateria (Doze), o vigia mantém a internet e o relógio de 1 minuto;
 *  - sobrepor: "aparecer sobre outros apps" deixa o app voltar para a frente e reabrir o serviço sozinho;
 *  - inicio: início automático das marcas que travam apps em segundo plano (Xiaomi, Oppo, Vivo, Huawei, Samsung...).
 *    O Android não informa se foi liberado: o painel marca como feito quando o cliente confirma.
 */
object Ajustes {
    private const val PACOTE_LICITAFORCE = "br.com.licitaforce.app"
    private val fabricantesInicio = listOf("xiaomi", "redmi", "poco", "oppo", "realme", "oneplus", "vivo", "iqoo", "huawei", "honor", "samsung", "asus", "letv", "itel", "tecno", "infinix")

    fun podePedirNotificacoes(ctx: Context): Boolean = Build.VERSION.SDK_INT >= 33 &&
        ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    fun notificacoes(ctx: Context): Boolean {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        return nm.areNotificationsEnabled() && !podePedirNotificacoes(ctx)
    }

    fun bateria(ctx: Context): Boolean =
        (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(ctx.packageName)

    fun sobrepor(ctx: Context): Boolean = Settings.canDrawOverlays(ctx)

    private fun canalAvisos(ctx: Context): Boolean? {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        val canal = nm.getNotificationChannel(VigiaService.CANAL_AVISOS) ?: return null
        return canal.importance != NotificationManager.IMPORTANCE_NONE
    }

    /** O fabricante pode oferecer um ajuste próprio. A disponibilidade exata é conferida pelo usuário. */
    private fun temInicio(): Boolean = fabricantesInicio.any { marca ->
        Build.MANUFACTURER.equals(marca, ignoreCase = true) || Build.BRAND.equals(marca, ignoreCase = true)
    }

    /** Compatibilidade da ponte antiga: informa só a presença do APK normal. */
    fun temAppLicitaforce(ctx: Context): Boolean = runCatching {
        ctx.packageManager.getPackageInfo(PACOTE_LICITAFORCE, 0); true
    }.getOrDefault(false)

    /**
     * Somente a permissão global de outro app no Android 13+. Um grant não indica
     * inscrição, canal habilitado ou entrega. O manifesto só torna visível o pacote oficial.
     */
    private fun avisosAppNormal(ctx: Context): String {
        val pm = ctx.packageManager
        try {
            pm.getPackageInfo(PACOTE_LICITAFORCE, 0)
        } catch (_: PackageManager.NameNotFoundException) {
            return "ausente"
        } catch (_: Exception) {
            return "desconhecido"
        }
        if (Build.VERSION.SDK_INT < 33) return "desconhecido"
        return runCatching {
            when (pm.checkPermission(Manifest.permission.POST_NOTIFICATIONS, PACOTE_LICITAFORCE)) {
                PackageManager.PERMISSION_DENIED -> "bloqueado"
                PackageManager.PERMISSION_GRANTED -> "permitido"
                else -> "desconhecido"
            }
        }.getOrDefault("desconhecido")
    }

    fun estado(ctx: Context): String = JSONObject()
        .put("avisosAppNormal", avisosAppNormal(ctx))
        .put("notificacoes", notificacoes(ctx))
        .put("pedirNotificacoes", podePedirNotificacoes(ctx))
        .put("canalAvisos", canalAvisos(ctx) ?: JSONObject.NULL)
        .put("bateria", bateria(ctx))
        .put("sobrepor", sobrepor(ctx))
        .put("inicio", temInicio())
        .put("marca", Build.MANUFACTURER.lowercase())
        .toString()

    /** Abre a tela do Android para o ajuste pedido. Devolve false se nenhuma tela abriu. */
    @SuppressLint("BatteryLife")
    fun abrir(tela: Activity, qual: String): Boolean {
        val pacote = Uri.parse("package:${tela.packageName}")
        val intent = when (qual) {
            "notificacoes", "notificacoes-config" -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, tela.packageName)
            "canal" -> Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, tela.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, VigiaService.CANAL_AVISOS)
            "bateria" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pacote)
            "sobrepor" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pacote)
            "detalhes" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pacote)
            else -> return false
        }
        return runCatching { tela.startActivity(intent) }.isSuccess
    }
}
