package br.com.licitaforce.celular

import org.junit.Assert.*
import org.junit.Test

class SaudePainelTest {
    @Test fun sinalConfirmadoMantemOPainelSemRecarregar() {
        val saude = SaudePainel(0)
        for (minuto in 1..20) {
            val agora = minuto * 60_000L
            saude.confirmar(agora)
            assertFalse(saude.recuperar(agora, true, false))
        }
        assertEquals(0, saude.recuperacoes)
    }

    @Test fun painelTravadoRecuperaSemEntrarEmRecarregamentoContinuo() {
        val saude = SaudePainel(0)
        assertFalse(saude.recuperar(179_999, true, false))
        assertTrue(saude.recuperar(180_000, true, false))
        assertFalse(saude.recuperar(240_000, true, false))
        assertFalse(saude.recuperar(479_999, true, false))
        assertTrue(saude.recuperar(480_000, true, false))
        saude.confirmar(500_000)
        assertFalse(saude.recuperar(600_000, true, false))
    }

    @Test fun naoInterrompeUsoNemRecarregaVigiaDesligado() {
        val saude = SaudePainel(0)
        assertFalse(saude.recuperar(600_000, true, true))
        assertFalse(saude.recuperar(600_000, false, false))
        assertFalse(saude.recuperar(660_000, true, false))
        assertTrue(saude.recuperar(780_000, true, false))
    }
}
