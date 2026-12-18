package br.com.licitaforce.celular

import br.com.licitaforce.celular.CaminhoPortal.Passo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CaminhoPortalTest {
    private val area = "https://www.comprasnet.gov.br/seguro/loginPortal.asp"

    @Test fun loginEEscolhaDaEmpresaFicamAVistaEConferemDeNovo() {
        val c = CaminhoPortal()
        assertEquals(Passo.Aguardar(4_000L), c.resultado(area, "", 0))
        assertEquals(Passo.Aguardar(4_000L), c.resultado(area, "", 4_000))
    }

    @Test fun areaNoEnderecoDoLoginSegueParaOCompras() {
        // A área de trabalho pode continuar no endereço do login: o que decide é o conteúdo.
        val c = CaminhoPortal()
        c.resultado(area, "", 0)
        assertEquals(Passo.Clicar, c.resultado(area, "clicou", 4_000))
    }

    @Test fun linkDoPortalAbreNaHora() {
        val c = CaminhoPortal()
        val link = "https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/iniciar-sessao"
        assertEquals(Passo.Abrir(link), c.resultado(area, link, 0))
    }

    @Test fun cliqueSemEfeitoTentaTresVezesEDepoisMostraFalha() {
        val c = CaminhoPortal()
        assertEquals(Passo.Clicar, c.resultado(area, "clicou", 0))
        assertEquals(Passo.Seguindo(15_500L), c.resultado(area, "clicou", 5_000))
        assertEquals(Passo.Clicar, c.resultado(area, "clicou", 20_000))
        assertEquals(Passo.Clicar, c.resultado(area, "clicou", 40_000))
        assertEquals(Passo.Falha, c.resultado(area, "clicou", 60_000))
    }

    @Test fun vaiEVemEntrePaginasAntigasParaNoLimiteTotal() {
        val c = CaminhoPortal()
        var t = 0L
        repeat(6) { i ->
            assertEquals(Passo.Clicar, c.resultado("$area?p=$i", "clicou", t)); t += 20_000
        }
        assertEquals(Passo.Falha, c.resultado("$area?p=9", "clicou", t))
    }

    @Test fun verAPaginaPausaAteTentarDeNovo() {
        val c = CaminhoPortal()
        c.resultado(area, "clicou", 0)
        c.pausar()
        assertEquals(Passo.Nada, c.resultado(area, "clicou", 60_000))
        c.reiniciar()
        assertEquals(Passo.Clicar, c.resultado(area, "clicou", 60_000))
    }

    @Test fun trilhaGuardaSoEnderecoSemQueryNemNumerosLongos() {
        assertEquals("https://www.comprasnet.gov.br/seguro/x.asp", TrilhaPortal.limpar("https://www.comprasnet.gov.br/seguro/x.asp?token=abc&cnpj=12345678000199"))
        assertEquals("https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/#/compras/…", TrilhaPortal.limpar("https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/#/compras/39302406000132022?x=1"))
        assertNull(TrilhaPortal.limpar(""))
        val t = TrilhaPortal(limite = 2)
        t.anotar("pagina", "https://a.gov.br/1", 1_000); t.anotar("pagina", "https://a.gov.br/1", 2_000)
        t.anotar("pagina", "https://a.gov.br/2", 3_000); t.anotar("popup", "https://a.gov.br/3", 4_000)
        assertEquals(listOf("3 pagina https://a.gov.br/2", "4 popup https://a.gov.br/3"), t.lista())
    }
}
