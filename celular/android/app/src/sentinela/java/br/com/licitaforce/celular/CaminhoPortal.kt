package br.com.licitaforce.celular

/**
 * Decide o próximo passo do app na área antiga do Comprasnet (a da faixa verde), a partir do que o código de leitura
 * achou na página (ver VigiaService.CODIGO_IR_PARA_COMPRAS):
 *  - "" : a página ainda não é a área de trabalho (login, escolha da empresa) ou está montando; confere de novo;
 *  - "https://…" : link do próprio portal para o Compras.gov.br novo; abre;
 *  - "clicou" : só deu para clicar no menu "Compras"; espera o portal reagir;
 *  - "sem-caminho" : é a área de trabalho, mas o caminho ainda não apareceu.
 * Cada passo no máximo a cada [intervaloMs], até [maxTentativas] por página e [maxPassos] no total: depois disso
 * mostra a falha com "Tentar de novo", nunca uma tela branca sem fim. Usa tempo monotônico.
 */
internal class CaminhoPortal(
    private val intervaloMs: Long = 20_000L,
    private val maxTentativas: Int = 3,
    private val maxPassos: Int = 6,
    private val maxConferencias: Int = 75,
) {
    sealed class Passo {
        /** Ainda não é a área de trabalho: a página fica à vista e o app confere de novo em [emMs]. */
        data class Aguardar(val emMs: Long) : Passo()
        /** É a área de trabalho: a tela de carregamento fica por cima e o app confere de novo em [emMs]. */
        data class Seguindo(val emMs: Long) : Passo()
        data class Abrir(val url: String) : Passo()
        object Clicar : Passo()
        object Falha : Passo()
        object Nada : Passo()
    }

    private var url: String? = null
    private var tentativas = 0
    private var passos = 0
    private var passoEm: Long? = null
    private var conferencias = 0
    private var pausado = false

    /** Login confirmado, entrada recarregada ou "Tentar de novo": começa do zero. */
    fun reiniciar() {
        url = null; tentativas = 0; passos = 0; passoEm = null; conferencias = 0; pausado = false
    }

    /** O cliente escolheu ver a página como está: o app não navega sozinho até [reiniciar]. */
    fun pausar() { pausado = true }

    fun resultado(urlAtual: String, achado: String, agora: Long): Passo {
        if (pausado) return Passo.Nada
        if (urlAtual != url) { url = urlAtual; tentativas = 0; conferencias = 0 }
        if (achado.isEmpty()) {
            conferencias++
            return if (conferencias <= maxConferencias) Passo.Aguardar(4_000L) else Passo.Nada
        }
        val desde = passoEm?.let { agora - it }
        if (desde != null && desde < intervaloMs) return Passo.Seguindo(intervaloMs - desde + 500L)
        if (tentativas >= maxTentativas || passos >= maxPassos) return Passo.Falha
        if (achado == "sem-caminho") {
            tentativas++
            passoEm = agora
            return Passo.Seguindo(3_000L)
        }
        tentativas++; passos++; passoEm = agora
        return if (achado.startsWith("https://")) Passo.Abrir(achado) else Passo.Clicar
    }
}

/** Últimas páginas do portal (só endereço e caminho, nunca a query), para o diagnóstico do aparelho. */
internal class TrilhaPortal(private val limite: Int = 15) {
    private val itens = ArrayDeque<String>()

    @Synchronized fun anotar(tipo: String, url: String?, agoraMs: Long) {
        val limpo = limpar(url) ?: return
        val item = "${agoraMs / 1000} $tipo $limpo"
        if (itens.lastOrNull()?.substringAfter(' ') == item.substringAfter(' ')) return
        itens.addLast(item.take(200))
        while (itens.size > limite) itens.removeFirst()
    }

    @Synchronized fun lista(): List<String> = itens.toList()

    companion object {
        /** https://host/caminho#rota, sem query e sem números longos (CNPJ, códigos de sessão). */
        fun limpar(url: String?): String? {
            if (url.isNullOrBlank()) return null
            val semQuery = url.substringBefore('?').let { base ->
                val frag = url.substringAfter('#', "")
                if (frag.isNotEmpty() && !base.contains('#')) "$base#${frag.substringBefore('?')}" else base
            }
            return semQuery.replace(Regex("\\d{8,}"), "…")
        }
    }
}
