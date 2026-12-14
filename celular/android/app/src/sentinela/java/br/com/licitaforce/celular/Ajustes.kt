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
 *  - bateria: a exceção da otimização reduz restrições em segundo plano, mas não garante atividade contínua;
 *  - sobrepor: "aparecer sobre outros apps" é opcional e não garante o reinício do serviço;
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

    /** App LicitaForce (o painel do site) instalado: o sino chega por ele e o Sentinela não repete. */
    fun temAppLicitaforce(ctx: Context): Boolean = runCatching {
        ctx.packageManager.getPackageInfo(PACOTE_LICITAFORCE, 0); true
    }.getOrDefault(false)

    /** Permissão global de outro app, não confirma inscrição, canal ou entrega. */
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
        val detalhes = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pacote)
        val destinos = when (qual) {
            "notificacoes", "notificacoes-config" -> listOf(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, tela.packageName))
            "canal" -> listOf(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, tela.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, VigiaService.CANAL_AVISOS))
            "bateria" -> listOf(
                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pacote),
                Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                detalhes,
            )
            "sobrepor" -> {
                // No Android 11+ o destino oficial é a lista; o sistema ignora o pacote.
                val lista = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) listOf(lista, detalhes)
                else listOf(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pacote), lista, detalhes)
            }
            "detalhes" -> listOf(detalhes)
            else -> return false
        }
        // O fabricante pode não disponibilizar todos os destinos. Abrir a tela não concede a permissão.
        return destinos.any { runCatching { tela.startActivity(it) }.isSuccess }
    }
}
