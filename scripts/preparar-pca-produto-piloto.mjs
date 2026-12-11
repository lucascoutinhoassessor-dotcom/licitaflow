import { readFile, writeFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { prepararIndicePca } from '../server/mercado-pca-produto.js'
export function gerarAmostraPca(dataColeta, pacotes) {
  const itens = [], planos = []
  for (const { unidade, orgao, pagina } of pacotes) {
    const m = /^(\d{14})-0-(\d{1,12})\/(20\d{2})$/.exec(unidade?.numeroControlePNCP)
    if (!m || unidade.cnpj !== m[1] || unidade.anoPca !== Number(m[3]) || unidade.sequencialPca !== Number(m[2]) ||
        orgao?.numeroControlePNCP !== unidade.numeroControlePNCP || orgao.codigoUnidade !== unidade.codigoUnidade || !Array.isArray(pagina)) {
      throw new Error('Metadados da unidade, plano e órgão não coincidem.')
    }
    planos.push({ id:`${unidade.cnpj}/${unidade.anoPca}/${unidade.sequencialPca}`, orgao:unidade.razaoSocial, uf:unidade.uf ?? null, esfera:orgao.esfera ?? null })
    for (const i of pagina) {
      if (i.cnpj !== unidade.cnpj || i.anoPca !== unidade.anoPca || i.sequencialPca !== unidade.sequencialPca || i.codigoUnidade !== unidade.codigoUnidade) {
        throw new Error('Um item aponta para outra unidade ou plano.')
      }
      itens.push({
        id: `${i.cnpj}/${i.anoPca}/${i.sequencialPca}/${i.numeroItem}`, descricao:i.descricao, orgao:unidade.razaoSocial, unidade:unidade.nomeUnidade,
        uf:unidade.uf ?? null, esfera:orgao.esfera ?? null, categoria:i.categoriaItemPcaNome, classificacao:i.classificacaoSuperiorNome,
        grupo:i.grupoContratacaoNome, codigoItem:i.codigoItem, pdmDescricao:i.pdmDescricao, medida:i.unidadeFornecimento,
        dataDesejada:i.dataDesejada ?? null, quantidade:i.quantidade ?? null, valorEstimado:i.valorTotal ?? null,
      })
    }
  }
  const saida = { versao:1, fonte:'PNCP/PCA', escopo:'parcial', dataColeta, planos, itens }
  if (!prepararIndicePca(saida)) throw new Error('A amostra não passou pela checagem de consistência.')
  return saida
}
if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const [, , dia, destino, ...args] = process.argv
  if (!dia || !destino || !args.length || args.length > 30 || args.length % 3) throw new Error('Use: DIA SAIDA UNIDADE ORGAO ITENS [UNIDADE ORGAO ITENS ...]')
  const pacotes = []
  for (let i = 0; i < args.length; i += 3) {
    const [unidade, orgao, pagina] = await Promise.all(args.slice(i, i+3).map(async arq => {
      if ((await stat(arq)).size > 4 * 1024 * 1024) throw new Error('Arquivo acima do limite do piloto.')
      return JSON.parse(await readFile(arq, 'utf8'))
    }))
    pacotes.push({ unidade, orgao:Array.isArray(orgao) ? orgao.find(o => o.numeroControlePNCP === unidade.numeroControlePNCP) : orgao, pagina })
  }
  await writeFile(destino, JSON.stringify(gerarAmostraPca(dia,pacotes)), {flag:'wx'})
}
