package br.com.licitaforce.celular

import android.content.Context
import android.view.View
import android.webkit.WebView

/**
 * WebView do vigia: o painel e o portal ficam a maior parte do tempo sem janela (app fechado, outro app na frente,
 * tela apagada). Sem janela, o WebView avisa o Chromium que a página está escondida e, uns 5 minutos depois, o
 * Chromium congela a página: o ciclo do app ainda chama o painel, o pedido de sinal sai e o banco grava, mas a
 * resposta, os relógios e a leitura do portal ficam parados até a página ser recarregada. O celular passava a maior
 * parte do tempo "sem sinal" no site, mesmo com o serviço vivo e a bateria liberada.
 *
 * Aqui a página nunca é dada como escondida pela janela: o Chromium não a congela. Ela não desenha nada sem janela,
 * então o custo é só o do JavaScript do vigia, que é o trabalho que ele precisa fazer.
 */
class WebViewVigia(contexto: Context) : WebView(contexto) {
    init {
        // Criado sem janela: já nasce visível para o Chromium.
        super.onWindowVisibilityChanged(View.VISIBLE)
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(View.VISIBLE)
    }
}
