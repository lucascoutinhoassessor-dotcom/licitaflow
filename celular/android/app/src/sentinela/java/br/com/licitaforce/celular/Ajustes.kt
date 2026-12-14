package br.com.licitaforce.celular

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ComponentName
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

    fun notificacoes(ctx: Context): Boolean {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (!nm.areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        return true
    }

    fun bateria(ctx: Context): Boolean =
        (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(ctx.packageName)

    fun sobrepor(ctx: Context): Boolean = Settings.canDrawOverlays(ctx)

    /** Há tela de início automático da marca deste celular? */
    fun temInicio(ctx: Context): Boolean = telaInicio(ctx) != null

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
        .put("bateria", bateria(ctx))
        .put("sobrepor", sobrepor(ctx))
        .put("inicio", temInicio(ctx))
        .put("marca", Build.MANUFACTURER.lowercase())
        .toString()

    /** Abre a tela do Android para o ajuste pedido. Devolve false se nenhuma tela abriu. */
    @SuppressLint("BatteryLife")
    fun abrir(ctx: Context, qual: String): Boolean {
        val pacote = Uri.parse("package:${ctx.packageName}")
        val tentativas: List<Intent> = when (qual) {
            "notificacoes" -> listOf(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName),
            )
            "bateria" -> listOf(
                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pacote),
                Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            )
            "sobrepor" -> listOf(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pacote))
            "inicio" -> listOfNotNull(telaInicio(ctx))
            else -> emptyList()
        } + Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pacote) // reserva: a ficha do app
        for (i in tentativas) {
            if (runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true }.getOrDefault(false)) return true
        }
        return false
    }

    /** Telas de início automático / apps protegidos das marcas que matam apps em segundo plano. */
    private fun telaInicio(ctx: Context): Intent? {
        val candidatas = listOf(
            "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
            "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
            "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
            "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity",
            "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
            "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity",
            "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity",
            "com.samsung.android.lool" to "com.samsung.android.sm.battery.ui.BatteryActivity",
            "com.samsung.android.lool" to "com.samsung.android.sm.ui.battery.BatteryActivity",
            "com.asus.mobilemanager" to "com.asus.mobilemanager.MainActivity",
            "com.letv.android.letvsafe" to "com.letv.android.letvsafe.AutobootManageActivity",
            "com.transsion.phonemaster" to "com.itel.autobootmanager.activity.AutoBootMgrActivity",
        )
        for ((pacote, classe) in candidatas) {
            val i = Intent().setComponent(ComponentName(pacote, classe))
            val achou = runCatching { ctx.packageManager.resolveActivity(i, PackageManager.MATCH_DEFAULT_ONLY) != null }.getOrDefault(false)
            if (achou) return i
        }
        return null
    }
}
