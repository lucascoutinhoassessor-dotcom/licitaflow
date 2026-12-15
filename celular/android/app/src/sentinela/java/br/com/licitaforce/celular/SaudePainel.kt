package br.com.licitaforce.celular

/** Usa tempo monotônico. Só o sinal aceito pelo banco confirma saúde do painel. */
internal class SaudePainel(agora: Long) {
    private var confirmadoEm = agora
    private var recuperadoEm: Long? = null
    @Volatile var recuperacoes = 0
        private set

    fun confirmar(agora: Long) { confirmadoEm = agora }

    fun recuperar(agora: Long, ligado: Boolean, emUso: Boolean): Boolean {
        if (!ligado) { confirmadoEm = agora; return false }
        if (emUso || agora - confirmadoEm < 180_000L) return false
        if (recuperadoEm?.let { agora - it < 300_000L } == true) return false
        recuperadoEm = agora
        recuperacoes++
        return true
    }
}
