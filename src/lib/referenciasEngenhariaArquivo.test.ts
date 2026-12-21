import { describe, expect, it } from 'vitest'
import { CABECALHO_CSV_REFERENCIA as header, filtrarReferencia, itemAdotavel, lerCsvEngenharia, lerSnapshotEngenharia } from './referenciasEngenhariaArquivo'

const snapshot=(estado='candidato_revisao_notas')=>JSON.stringify({
  schema:2,estado,meta:{fonte:'SINAPI',uf:'RJ',competencia:'2026-10',regime:'sem_desoneracao',revisao:'local'},
  itens:[{codigo:'001',descricao:'Mão de obra',unidade:'h',tipo:'composicao',grupo:'Equipe',custo_serie_decimal:'0'}],
})
const csv=(...linhas:string[])=>'\uFEFF'+[header,...linhas].join('\r\n')
const ref='RJ;2026-10;sem_desoneracao'

describe('referências da sessão',()=>{
  it('lê CSV UTF-8 e mantém o código textual e os decimais de uma competência explícita',()=>{
    const externo=csv('001;"Mão de obra; apoio ""especial""";h;composicao;Equipe;8,5231;'+ref,'001;Pó de pedra;kg;insumo;Material;;'+ref)
    const lote=lerCsvEngenharia(externo,'meu-arquivo.csv')
    expect(lote).toMatchObject({fonte:'PRÓPRIA',uf:'RJ',competencia:'2026-10',regime:'sem_desoneracao',revisao:'meu-arquivo.csv'})
    expect(filtrarReferencia(lote.itens,'mao equipe','composicao')).toEqual([lote.itens[0]])
    expect(lote.itens[0]).toMatchObject({codigo:'001',descricao:'Mão de obra; apoio "especial"',custoDecimal:'8.5231'})
    expect(lote.itens[1].custoDecimal).toBeNull()
    expect(itemAdotavel(lote,lote.itens[0])).toBe(true)
    expect(itemAdotavel(lote,lote.itens[1])).toBe(false)
  })
  it('rejeita concorrência de competências, linhas duplicadas, aspas inválidas e notação ambígua',()=>{
    for(const linhas of [
      ['001;Descrição;h;composicao;Equipe;8,00;'+ref,'002;Outro;h;composicao;Equipe;8,00;RJ;2026-11;sem_desoneracao'],
      ['001;Descrição;h;composicao;Equipe;8,00;'+ref,'001;Outro;h;composicao;Equipe;8,00;'+ref],
      ['001;"Descrição"x;h;composicao;Equipe;8,00;'+ref],
      ['001;Descrição;h;composicao;Equipe;3.025,10;'+ref],
      ['001;Desc'+String.fromCharCode(0)+'rição;h;composicao;Equipe;8;'+ref],
    ]) expect(()=>lerCsvEngenharia(csv(...linhas),'meu-arquivo.csv')).toThrow()
  })
  it('separa a consulta do snapshot da adoção de preço e não interpreta zero oficial como preço',()=>{
    const lote=lerSnapshotEngenharia(snapshot())
    expect(lote.estado).toBe('candidato_revisao_notas')
    expect(lote.itens[0].custoDecimal).toBeNull()
    expect(itemAdotavel(lote,{...lote.itens[0],custoDecimal:'10'})).toBe(false)
    expect(()=>lerSnapshotEngenharia(snapshot('fixture'))).toThrow()
    expect(()=>lerSnapshotEngenharia(snapshot('publicado'))).toThrow()
  })
})
