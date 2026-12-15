package br.com.licitaforce.celular

import org.junit.Assert.*
import org.junit.Test

class ResumoDoSinoTest {
    @Test fun preservaPushNovoOutrasEmpresasEServicoFixo() {
        val atual = AvisoNaBarra("aviso", 1, "org", 10, false)
        val outros = listOf(atual.copy(tag="novo", postadoEm=30), atual.copy(tag="outro", org="outra"), atual.copy(tag="vigia", fixo=true), atual.copy(tag="lf-portal"), atual.copy(tag="lf-sino-outra"))
        assertEquals(listOf(atual), substituiveisDoSino(listOf(atual) + outros, "org", true, 20))
    }
    @Test fun legadoSoPodeSerSubstituidoQuandoNaoHaOutraOrganizacao() {
        val legado = AvisoNaBarra("legado", 1, null, 10, false)
        assertTrue(substituiveisDoSino(listOf(legado), "org", false, 20).isEmpty())
        assertEquals(listOf(legado), substituiveisDoSino(listOf(legado), "org", true, 20))
    }
}
