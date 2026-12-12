package br.com.licitaforce.celular

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast

/**
 * Tudo o que o app precisa para trabalhar em segundo plano, conferido toda vez que a tela abre (onResume):
 *  1. versão nova publicada: tela de atualização que não fecha (o download começa sozinho; o app só segue atualizado);
 *  2. permissão de notificações;
 *  3. fora da otimização de bateria (senão o Android segura o app com a tela apagada).
 * Um pedido por vez, na ordem: cada pedido abre uma tela do Android e a volta dela chama o onResume de novo.
 */
object Preparo {
    private var dialogo: AlertDialog? = null
    private var versaoConferidaEm = 0L
    private var pediuNotificacao = false
    private var pediuBateria = false

    fun conferir(tela: Activity, chave: String, nomeApp: String) {
        if (dialogo?.isShowing == true) return
        val agora = System.currentTimeMillis()
        if (agora - versaoConferidaEm < 20_000) { permissoes(tela); return }
        versaoConferidaEm = agora
        Thread {
            val nova = Atualizador.versaoPublicada(chave) > Atualizador.versaoInstalada(tela)
            tela.runOnUiThread {
                if (tela.isFinishing || tela.isDestroyed) return@runOnUiThread
                if (nova) exigirAtualizacao(tela, nomeApp) else permissoes(tela)
            }
        }.start()
    }

    private fun exigirAtualizacao(tela: Activity, nomeApp: String) {
        val aviso: (String) -> Unit = { m -> tela.runOnUiThread { Toast.makeText(tela.applicationContext, m, Toast.LENGTH_LONG).show() } }
        dialogo = AlertDialog.Builder(tela)
            .setTitle("Atualização do $nomeApp")
            .setMessage("Há uma versão nova. O app só continua depois de atualizar: o download já começou e o Android vai pedir para confirmar a instalação.")
            .setCancelable(false)
            .setPositiveButton("Atualizar", null)
            .create().also { d ->
                d.setCanceledOnTouchOutside(false)
                d.setOnShowListener { d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { Atualizador.iniciar(tela, aviso) } }
                d.show()
            }
        Atualizador.iniciar(tela, aviso)
    }

    private fun permissoes(tela: Activity) {
        if (Build.VERSION.SDK_INT >= 33 && tela.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (!pediuNotificacao) {
                pediuNotificacao = true
                if (tela.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) || !jaPediuAntes(tela)) {
                    marcarPedido(tela)
                    tela.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 41)
                } else {
                    // Negada de vez: só a tela de configurações do app liga de novo.
                    pedir(tela, "Ative as notificações", "Sem elas os avisos não chegam ao celular. Toque em Ativar e ligue as notificações do app.",
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, tela.packageName))
                }
                return
            }
        }
        val pm = tela.getSystemService(PowerManager::class.java)
        if (!pm.isIgnoringBatteryOptimizations(tela.packageName) && !pediuBateria) {
            pediuBateria = true
            @Suppress("BatteryLife")
            val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${tela.packageName}"))
            runCatching { tela.startActivity(i) }.onFailure {
                runCatching { tela.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
            }
        }
    }

    private fun jaPediuAntes(tela: Activity) = tela.getSharedPreferences("lf", Activity.MODE_PRIVATE).getBoolean("pediu_notificacao", false)
    private fun marcarPedido(tela: Activity) = tela.getSharedPreferences("lf", Activity.MODE_PRIVATE).edit().putBoolean("pediu_notificacao", true).apply()

    private fun pedir(tela: Activity, titulo: String, texto: String, destino: Intent) {
        dialogo = AlertDialog.Builder(tela).setTitle(titulo).setMessage(texto)
            .setPositiveButton("Ativar") { _, _ -> runCatching { tela.startActivity(destino) } }
            .setNegativeButton("Agora não", null)
            .show()
    }
}
