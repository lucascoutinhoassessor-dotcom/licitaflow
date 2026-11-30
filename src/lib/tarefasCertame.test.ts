import {describe,it,expect} from 'vitest'
import {MODALIDADES} from './dominio'
import {modeloCertame,sugestoesPadrao} from './tarefasModelo'
describe('tarefas por certame',()=>{
 it('tem modelos próprios para todas as modalidades e chaves únicas',()=>{for(const tipo of Object.keys(MODALIDADES) as (keyof typeof MODALIDADES)[]){const m=modeloCertame(tipo);expect(m.length).toBeGreaterThan(3);expect(new Set(m.map(t=>t.chave)).size).toBe(m.length)}})
 it('não aplica regra de pregão às contratações sem disputa',()=>{for(const t of ['inexigibilidade','credenciamento','manifestacao_interesse','pre_qualificacao'] as const){expect(modeloCertame(t).some(m=>m.tipoPrazo==='sessao')).toBe(false);expect(modeloCertame(t).some(m=>m.chave==='preco-limite')).toBe(false)}})
 it('controla o teto máximo de leilão e conserva deduplicação',()=>{const m=sugestoesPadrao(null,[],new Date(),'leilao_eletronico');expect(m.some(t=>t.titulo.includes('teto máximo'))).toBe(true);const r=sugestoesPadrao(null,[m[0].titulo],new Date(),'leilao_eletronico');expect(r).toHaveLength(m.length-1);expect(r.every(t=>t.quando===null)).toBe(true)})
})
