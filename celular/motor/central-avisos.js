// Mesma central do sino principal: o RPC usa auth.uid() e valida a organização no servidor.
export async function carregarCentralDoVigia(sb, usuario, org) {
  if (!usuario || !org) throw new Error('Conta ou organização ausente')
  const { data: sessao, error: erroSessao } = await sb.auth.getSession()
  if (erroSessao || sessao?.session?.user?.id !== usuario) throw new Error('Conta mudou')
  const { data, error } = await sb.rpc('central_notificacoes', {
    p_org: org, p_pagina: 1, p_so_nao_lidas: true,
  })
  if (error || !Number.isSafeInteger(data?.naoLidas) || data.naoLidas < 0 || !Array.isArray(data.itens)) {
    throw new Error('Consulta de avisos indisponível')
  }
  return {
    naoLidas: data.naoLidas,
    itens: data.itens.filter((item) => item?.lida === false && typeof item.titulo === 'string' && typeof item.texto === 'string')
      .slice(0, 8).map(({ titulo, texto }) => ({ titulo, texto })),
  }
}
