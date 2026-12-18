package br.com.licitaforce.celular

import org.junit.Assert.assertEquals
import org.junit.Test

class RecuperacaoRenderizadorTest {
    @Test fun primeiraQuedaRecriaNaHora() {
        val r = RecuperacaoRenderizador()
        assertEquals(0L, r.queda(1_000_000))
        assertEquals(1, r.quedas)
    }

    @Test fun quedasSeguidasEsperamCadaVezMaisAteCincoMinutos() {
        val r = RecuperacaoRenderizador()
        val esperas = (0 until 7).map { r.queda(1_000_000L + it * 60_000L) }
        assertEquals(listOf(0L, 5_000L, 30_000L, 120_000L, 300_000L, 300_000L, 300_000L), esperas)
        assertEquals(7, r.quedas)
    }

    @Test fun dezMinutosSemQuedaVoltaARecriarNaHora() {
        val r = RecuperacaoRenderizador()
        r.queda(0); r.queda(60_000); r.queda(120_000)
        assertEquals(0L, r.queda(120_000 + 600_000))
        assertEquals(4, r.quedas)
    }
}
