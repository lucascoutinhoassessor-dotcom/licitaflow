import { describe, expect, it, vi } from 'vitest'
import { cifrar } from './asaas.js'
import { aplicarVisualGrupo, conectarEvolution, estadoEvolution, evo, montarGrupoEmpresa, preencher, processarWhatsapp } from './evolution.js'
import { garantirWebhookDireto, senhaWhatsappDireto } from './whatsappDireto.mjs'
import { dadosConfig, executarWhatsappMaster, urlEvolution } from './whatsappMaster.js'

const env = { CREDENCIAIS_CHAVE: 'teste' } as Record<string, string>
const cfg = { url: 'https://1-2-3-4.sslip.io', instancia: 'licitaforce', chave: 'k'.repeat(24) }
const resposta = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status })
type Chamada = [string, RequestInit]

describe('Evolution API', () => {
  it('manda a apikey e devolve a mensagem de erro da Evolution', async () => {
    const fetcher = vi.fn(async () => resposta({ status: 400, response: { message: [['Instance not found']] } }, 400))
    await expect(evo(cfg, 'instance/connect/licitaforce', { fetcher: fetcher as never })).rejects.toThrow('WhatsApp: Instance not found')
    const [url, op] = fetcher.mock.calls[0] as unknown as Chamada
    expect(url).toBe('https://1-2-3-4.sslip.io/instance/connect/licitaforce')
    expect((op.headers as Record<string, string>).apikey).toBe(cfg.chave)
  })

  it('lê o estado nas respostas da v2 e da v1', async () => {
    const v2 = vi.fn(async () => resposta([{ name: 'licitaforce', connectionStatus: 'open', ownerJid: '5521987654321@s.whatsapp.net', profileName: 'LF' }]))
    expect(await estadoEvolution(cfg, v2 as never)).toEqual({ existe: true, conectado: true, numero: '5521987654321', nome: 'LF' })
    const v1 = vi.fn(async () => resposta([{ instance: { instanceName: 'licitaforce', status: 'close' } }]))
    expect(await estadoEvolution(cfg, v1 as never)).toMatchObject({ existe: true, conectado: false })
    const nada = vi.fn(async () => resposta([]))
    expect(await estadoEvolution(cfg, nada as never)).toMatchObject({ existe: false })
  })

  it('conectar cria a instância que não existe e devolve o QR', async () => {
    const rotas: string[] = []
    const fetcher = vi.fn(async (url: string) => {
      rotas.push(url.replace(cfg.url, ''))
      if (url.includes('fetchInstances')) return resposta([])
      if (url.includes('instance/create')) return resposta({ instance: { instanceName: 'licitaforce' } }, 201)
      return resposta({ base64: 'data:image/png;base64,' + 'A'.repeat(200), pairingCode: 'ABCD1234' })
    })
    const r = await conectarEvolution(cfg, fetcher as never)
    expect(rotas).toEqual(['/instance/fetchInstances?instanceName=licitaforce', '/instance/create', '/instance/connect/licitaforce'])
    expect(r).toMatchObject({ conectado: false, codigo: 'ABCD1234' })
    expect(r.qr?.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('aguarda o QR quando o primeiro connect ainda não tem imagem', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(resposta([{ name: cfg.instancia, connectionStatus: 'connecting' }]))
      .mockResolvedValueOnce(resposta({ count: 0 })).mockResolvedValueOnce(resposta({ base64: 'A'.repeat(200) }))
    const esperar = vi.fn()
    const r = await conectarEvolution(cfg, fetcher, esperar)
    expect(r.qr).toMatch(/^data:image\/png;base64,/)
    expect(esperar).toHaveBeenCalledTimes(1)
  })

  it('usa o QR da criação quando a busca filtrada retorna 404 e a lista está vazia', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(resposta({}, 404)).mockResolvedValueOnce(resposta([]))
      .mockResolvedValueOnce(resposta({ qrcode: { base64: 'A'.repeat(200) } }))
    expect((await conectarEvolution(cfg, fetcher)).qr).toBeTruthy()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('não cria instância se o servidor inteiro responder 404', async () => {
    const fetcher = vi.fn(async () => resposta({}, 404))
    await expect(conectarEvolution(cfg, fetcher as never)).rejects.toThrow('404')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('cria o grupo da empresa com o master como administrador e manda as boas-vindas', async () => {
    const corpos: Record<string, unknown> = {}
    const fetcher = vi.fn(async (url: string, op: RequestInit) => {
      const rota = url.replace(cfg.url + '/', '').split('?')[0].split('/').slice(0, 2).join('/')
      corpos[rota] = op.body ? JSON.parse(String(op.body)) : null
      if (rota === 'group/create') return resposta({ id: '120363012345678901@g.us', subject: 'x' })
      if (rota === 'group/inviteCode') return resposta({ inviteUrl: 'https://chat.whatsapp.com/AbC123?x=1', inviteCode: 'AbC123' })
      return resposta({ ok: true })
    })
    const r = await montarGrupoEmpresa(cfg, { telefone_master: '5511999990000', nome_grupo: 'LicitaForce · {empresa}', boas_vindas: 'Olá, {empresa}!' },
      { empresa: 'Acme Ltda', telefones: ['5521987654321'] }, fetcher as never)
    expect(r).toEqual({ jid: '120363012345678901@g.us', convite: 'https://chat.whatsapp.com/AbC123', nome: 'LicitaForce · Acme Ltda', participantes: ['5521987654321', '5511999990000'] })
    expect(corpos['group/create']).toMatchObject({ subject: 'LicitaForce · Acme Ltda', participants: ['5521987654321', '5511999990000'] })
    expect(corpos['group/updateParticipant']).toEqual({ action: 'promote', participants: ['5511999990000'] })
    expect(corpos['message/sendText']).toEqual({ number: '120363012345678901@g.us', text: 'Olá, Acme Ltda!\u2060' })
    expect(corpos['group/create']).toMatchObject({ description: expect.stringMatching(/^Canal da Acme Ltda com a Consultora[^]*funil/) })
    expect(corpos['group/updateGroupPicture']).toEqual({ image: 'https://licitaforce.com.br/icons/icone-512.png' })
  })

  it('a falha da imagem não impede o grupo e aparece no resultado', async () => {
    const fetcher = vi.fn(async (url: string) => url.includes('updateGroupPicture') ? resposta({}, 500) : resposta({ id: '120363012345678901@g.us' }))
    await expect(montarGrupoEmpresa(cfg, {}, { empresa: 'X', telefones: ['5521987654321'] }, fetcher as never)).resolves.toMatchObject({ jid: '120363012345678901@g.us' })
    expect(await aplicarVisualGrupo(cfg, '120363012345678901@g.us', 'X', fetcher as never)).toEqual({ descricao: true, imagem: false })
  })

  it('não cria grupo de empresa sem celular', async () => {
    await expect(montarGrupoEmpresa(cfg, { telefone_master: '5511999990000' }, { empresa: 'X', telefones: [] }, vi.fn() as never)).rejects.toThrow('celular')
  })

  it('nome do grupo com até 100 caracteres', () => {
    expect(preencher('LF · {empresa}', 'y'.repeat(200), 100).length).toBe(100)
  })
})

describe('rodada do agendador', () => {
  const linha = { ativo: true, url: cfg.url, instancia: 'licitaforce', chave_cifrada: cifrar(cfg.chave, env), telefone_master: null, nome_grupo: 'LF · {empresa}', boas_vindas: '' }

  it('desligado: só confere o token e não fala com a Evolution', async () => {
    const chamar = vi.fn(async (p: string) => p.includes('whatsapp_config') ? [{ ...linha, ativo: false }] : null)
    const fetcher = vi.fn()
    expect(await processarWhatsapp({ token: 't', chamar, env, fetcher: fetcher as never })).toMatchObject({ motivo: 'WhatsApp desligado' })
    expect(chamar).toHaveBeenCalledWith('/rest/v1/rpc/lembretes_autorizar', expect.anything())
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('preserva as tentativas enquanto espera pelo QR ou pelo túnel', async () => {
    for (const r of [resposta([{ name: cfg.instancia, connectionStatus: 'connecting' }]), resposta({}, 503)]) {
      const chamar = vi.fn(async (p: string) => p.includes('whatsapp_config') ? [linha] : null)
      await processarWhatsapp({ token: 't', chamar, env, fetcher: vi.fn().mockResolvedValue(r) })
      expect(chamar).toHaveBeenCalledWith('/rest/v1/rpc/lembretes_autorizar', expect.anything())
      expect(chamar).not.toHaveBeenCalledWith('/rest/v1/rpc/whatsapp_lote', expect.anything())
    }
  })

  it('cria grupo, entrega a fila e devolve o resultado de cada item ao banco', async () => {
    let rodada = 0
    const rpcs: { nome: string; corpo: Record<string, unknown> }[] = []
    const chamar = vi.fn(async (p: string, op?: RequestInit) => {
      if (p.includes('whatsapp_config')) return [linha]
      const nome = p.split('/rpc/')[1]
      const corpo = JSON.parse(String(op?.body ?? '{}'))
      rpcs.push({ nome, corpo })
      if (nome === 'whatsapp_lote') return rodada++ ? { ativo: true, criar: [], sincronizar: [], envios: [] } : {
        ativo: true,
        criar: [{ org: 'o1', empresa: 'Acme', telefones: ['5521987654321'] }],
        sincronizar: [],
        envios: [{ id: 'e1', texto: '*Oi*', grupo: '120363012345678901@g.us' }, { id: 'e2', texto: 'x', grupo: null }],
      }
      return null
    })
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('fetchInstances')) return resposta([{ name: cfg.instancia, connectionStatus: 'open' }])
      return url.includes('group/create') ? resposta({ id: '120363000000000001@g.us' }) : url.includes('inviteCode') ? resposta({}) : resposta({ ok: true })
    })
    const r = await processarWhatsapp({ token: 't', chamar, env, fetcher: fetcher as never, esperar: async () => undefined })
    expect(r).toMatchObject({ grupos: 1, enviadas: 1, falhas: 1 })
    expect(rpcs.find((x) => x.nome === 'whatsapp_grupo_concluir')?.corpo).toMatchObject({ p_token: 't', p_org: 'o1', p_jid: '120363000000000001@g.us', p_erro: null })
    const concluidos = rpcs.filter((x) => x.nome === 'whatsapp_envio_concluir').map((x) => x.corpo)
    expect(concluidos).toEqual([
      { p_token: 't', p_id: 'e1', p_ok: true, p_erro: null },
      { p_token: 't', p_id: 'e2', p_ok: false, p_erro: 'Grupo pausado, removido ou ainda não criado' },
    ])
  })
})

describe('ações do master', () => {
  it('aceita só endereço https sem caminho', () => {
    expect(urlEvolution('https://1-2-3-4.sslip.io/manager/')).toBe('https://1-2-3-4.sslip.io')
    expect(urlEvolution('https://evo.exemplo.com:8443')).toBe('https://evo.exemplo.com:8443')
    expect(urlEvolution('http://1.2.3.4:8080')).toBeNull()
    expect(urlEvolution('https://user:senha@x.com')).toBeNull()
  })

  it('não restaura a documentação ou um túnel antigo de uma aba desatualizada', () => {
    const linha = { url: 'https://novo.trycloudflare.com' }
    expect(() => dadosConfig({ url: 'https://doc.evolution-api.com' }, linha, env)).toThrow('servidor')
    expect(() => dadosConfig({ url: 'https://antigo.trycloudflare.com' }, linha, env)).toThrow('Recarregue')
    expect(dadosConfig({ url: linha.url }, linha, env)).toEqual({})
    expect(dadosConfig({ url: cfg.url, urlAnterior: linha.url }, linha, env)).toEqual({ url: cfg.url })
  })

  it('valida o formulário e cifra a chave', () => {
    const d = dadosConfig({ url: 'https://a.sslip.io', chave: 'a'.repeat(32), telefone_master: '(21) 98765-4321', grupos_por_hora: 4 }, null, env)
    expect(d).toMatchObject({ url: 'https://a.sslip.io', telefone_master: '5521987654321', grupos_por_hora: 4 })
    expect(String(d.chave_cifrada).startsWith('v1:')).toBe(true)
    expect(() => dadosConfig({ ativo: true }, { url: null, chave_cifrada: null }, env)).toThrow('antes de ligar')
    expect(() => dadosConfig({ nome_grupo: 'Grupo sem variável' }, null, env)).toThrow('{empresa}')
    expect(() => dadosConfig({ grupos_por_hora: 50 }, null, env)).toThrow('1 a 20')
  })

  it('sem migração: avisa em vez de quebrar', async () => {
    const r = await executarWhatsappMaster({ acao: 'wpp_status' }, { chamar: vi.fn(async () => []), env })
    expect(r.status).toBe(503)
  })

  it('não cria grupo manual enquanto o WhatsApp estiver desconectado', async () => {
    const linha = { url: cfg.url, instancia: cfg.instancia, chave_cifrada: cifrar(cfg.chave, env) }
    const chamar = vi.fn(async (p: string) => p.includes('whatsapp_config') ? [linha] : p.includes('organizations') ? [{ nome: 'Empresa' }] : [])
    const fetcher = vi.fn().mockResolvedValue(resposta([{ name: cfg.instancia, connectionStatus: 'close' }]))
    const r = await executarWhatsappMaster({ acao: 'wpp_grupo', operacao: 'criar', org: '11111111-1111-4111-8111-111111111111' }, { chamar, fetcher, env })
    expect(r.json.error).toContain('QR Code')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('canal direto', () => {
  const servico = 'servico-sintetico'
  const senha = senhaWhatsappDireto(servico, 'licitaforce')
  const simular = (webhook: unknown, groupsIgnore = true) => {
    const enviados: [string, Record<string, unknown>][] = []
    const fetcher = vi.fn(async (url: string, op: RequestInit) => {
      const rota = new URL(url).pathname
      if (op.method === 'POST') { enviados.push([rota, JSON.parse(String(op.body))]); return resposta({}) }
      return resposta(rota.startsWith('/webhook/') ? webhook : { groupsIgnore, rejectCall: false })
    })
    return { enviados, fetcher: fetcher as never }
  }
  it('liga o aviso no servidor hospedado e libera grupos, inclusive no lugar da ponte antiga', async () => {
    for (const webhook of [null, { enabled: true, url: 'http://consultora:8787/eventos/x', events: ['MESSAGES_UPSERT'] }]) {
      const { enviados, fetcher } = simular(webhook)
      expect(await garantirWebhookDireto(cfg, { servico, fetcher })).toBe('ligada')
      expect(enviados[0]).toEqual(['/webhook/set/licitaforce', { webhook: { enabled: true, url: 'https://licitaforce.com.br/api/push',
        headers: { 'x-lf-whatsapp': senha }, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] } }])
      expect(enviados[1]).toEqual(['/settings/set/licitaforce', { groupsIgnore: false, rejectCall: false }])
    }
  })
  it('não regrava o que já está certo, não toma webhook alheio e não mexe no PC', async () => {
    const certo = simular({ enabled: true, url: 'https://licitaforce.com.br/api/push', headers: { 'x-lf-whatsapp': senha }, webhookByEvents: false, events: ['MESSAGES_UPSERT'] }, false)
    expect(await garantirWebhookDireto(cfg, { servico, fetcher: certo.fetcher })).toBe('ligada')
    const alheio = simular({ enabled: true, url: 'https://outro.example/x', events: [] })
    expect(await garantirWebhookDireto(cfg, { servico, fetcher: alheio.fetcher })).toBe('outra')
    const pc = simular(null)
    expect(await garantirWebhookDireto({ ...cfg, url: 'https://a-b.trycloudflare.com' }, { servico, fetcher: pc.fetcher })).toBe('pc')
    expect([...certo.enviados, ...alheio.enviados, ...pc.enviados]).toEqual([])
  })
  it('aceita a chave gerada pela hospedagem (base64)', () => {
    expect(dadosConfig({ chave: 'Ab+/'.repeat(10) + 'Abc=' }, null, env).chave_cifrada).toBeTruthy()
  })
})
