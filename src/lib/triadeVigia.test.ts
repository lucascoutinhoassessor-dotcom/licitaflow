import { describe, expect, it } from 'vitest'
import { estadoAparelho, textoSituacao, type AparelhoVigia, type ResumoVigia } from './triadeVigia'

const pc: AparelhoVigia = { id: 'pc', nome: 'Escritório', tipo: 'computador', versao: '0.2.22', sinal_em: '2026-12-12T12:00:00Z', vivo: true, logado: true }
const cel: AparelhoVigia = { id: 'cel', nome: 'Galaxy', tipo: 'android', versao: '1.0.0', sinal_em: '2026-12-12T12:00:00Z', vivo: true, logado: true }
const base: ResumoVigia = { situacao: 'computador', motivo: null, precisa: true, eleito: { id: 'pc', nome: 'Escritório', tipo: 'computador', sinal_em: '' }, dispositivos: [pc, cel] }

describe('tríade do Sentinela', () => {
  it('descreve quem está vigiando', () => {
    expect(textoSituacao(base)).toMatchObject({ cor: 'azul', titulo: 'Computador conectado ao vigia' })
    expect(textoSituacao({ ...base, situacao: 'celular', eleito: { id: 'cel', nome: 'Galaxy', tipo: 'android', sinal_em: '' } }).detalhe).toContain('celular Galaxy está selecionado')
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'sem_login', eleito: null }).cor).toBe('amarelo')
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'desligado', eleito: null }).cor).toBe('vermelho')
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'desligado', eleito: null, dispositivos: [] }).titulo).toBe('Nenhum aparelho conectado')
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'sem_sinal', eleito: null }).detalhe).toContain('sinal recente')
    expect(textoSituacao({ ...base, motivo: 'sem_leitura' })).toMatchObject({ cor: 'amarelo', titulo: 'Leitura do portal não confirmada' })
    expect(textoSituacao(base).detalhe).not.toContain('está lendo')
  })
  it('marca o papel de cada aparelho', () => {
    expect(estadoAparelho(pc, 'pc')).toMatchObject({ texto: 'conectado, aguardando leitura', cor: 'azul' })
    expect(estadoAparelho({ ...pc, ultima_leitura_confirmada_em: '2026-12-12T12:00:00Z' }, 'pc').texto).toBe('selecionado para vigiar')
    expect(estadoAparelho(pc, 'pc', 'sem_leitura').cor).toBe('amarelo')
    expect(estadoAparelho({ ...pc, ultima_leitura_confirmada_em: 'inválida' }, 'pc').texto).toBe('conectado, aguardando leitura')
    expect(estadoAparelho(cel, 'pc').texto).toBe('de reserva')
    expect(estadoAparelho({ ...cel, logado: false }, 'pc').texto).toBe('ligado, sem login no portal')
    expect(estadoAparelho({ ...cel, logado: false, vivo: false }, 'pc').texto).toBe('sem sinal recente')
    expect(estadoAparelho({ ...cel, logado: false, leitura_portal: 'sem_leitura' }, 'pc').texto).toBe('leitura não confirmada')
  })
})
