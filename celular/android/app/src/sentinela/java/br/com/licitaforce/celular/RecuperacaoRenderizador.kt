package br.com.licitaforce.celular

/**
 * Quando o Android encerra o processo que desenha as páginas (o renderizador do WebView), o vigia recria o painel e
 * o portal. A primeira queda recria na hora; quedas seguidas esperam cada vez mais (até 5 min), para não entrar em
 * ciclo de recriar e cair. Depois de 10 min sem queda, volta a recriar na hora. Usa tempo monotônico.
 */
internal class RecuperacaoRenderizador {
    companion object {
        private val ESPERAS_MS = longArrayOf(0L, 5_000L, 30_000L, 120_000L, 300_000L)
        private const val CALMA_MS = 600_000L
    }

    private var ultimaQuedaEm: Long? = null
    private var seguidas = 0
    @Volatile var quedas = 0
        private set

    /** Registra uma queda e devolve quanto esperar antes de recriar as páginas. */
    fun queda(agora: Long): Long {
        quedas++
        seguidas = if (ultimaQuedaEm?.let { agora - it < CALMA_MS } == true) seguidas + 1 else 0
        ultimaQuedaEm = agora
        return ESPERAS_MS[seguidas.coerceAtMost(ESPERAS_MS.size - 1)]
    }
}
