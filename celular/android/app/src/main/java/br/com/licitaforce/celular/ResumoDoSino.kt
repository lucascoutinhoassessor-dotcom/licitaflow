package br.com.licitaforce.celular

internal data class AvisoNaBarra(val tag: String?, val id: Int, val org: String?, val postadoEm: Long, val fixo: Boolean)

/** Uma consulta antiga nunca remove um push novo ou os avisos de outra empresa. */
internal fun substituiveisDoSino(avisos: List<AvisoNaBarra>, org: String, unica: Boolean, consultadoEm: Long) = avisos.filter {
    !it.fixo && it.postadoEm <= consultadoEm && it.tag !in setOf("lf-portal", "lf-versao") &&
        it.tag?.startsWith("lf-sino-") != true && (it.org == org || unica && it.org.isNullOrEmpty())
}
