package br.com.licitaforce.celular

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Celular ligado de novo ou app atualizado: com o vigia ligado, o serviço volta sozinho. O login do
 * Compras.gov.br não sobrevive ao reinício; o painel avisa por notificação para o cliente entrar de novo.
 */
class Inicio : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (VigiaService.ligado(context)) runCatching { VigiaService.iniciar(context) }
    }
}
