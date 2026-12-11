import { describe, expect, it } from 'vitest'
import { contratosDaVitoria, processosDaVitoria, variantesControleRelatorio } from './vinculosRelatorioDisputas'

const controle = '10544921000150-1-000009/2026'
const escopo = { org:'a', empresa:'1', controle }
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const p = {id: uuid(1), org_id:'a', empresa_id:'1', pncp_controle: controle}
const c = {id:uuid(10), org_id:'a', empresa_id:'1', processo_id:p.id, numero:'001/2026'}

describe('vínculos confirmados de contratos com homologação', () => {
  it('só aceita variações de preenchimento do mesmo número oficial', () => {
    expect(variantesControleRelatorio(controle)).toEqual([1,2,3,4,5,6,7,8,9].map(n=>`10544921000150-1-${'9'.padStart(n,'0')}/2026`))
    expect(variantesControleRelatorio("10544921000150-1-000000/2026")).toEqual([])
    expect(variantesControleRelatorio("10544921000150/90019/2026")).toEqual([])
    expect(variantesControleRelatorio("10544921000150-5-9/2026")).toEqual([])
  })
  it('nunca liga outra organização, outro CNPJ da organização ou compra de mesmo número diferente', () => {
    const result = processosDaVitoria(escopo,[
      p, {...p,id:uuid(2),org_id:'b'}, {...p,id:uuid(3),empresa_id:'2'},
      {...p,id:uuid(4),pncp_controle:'10544921000150-1-9/2025'}, {...p,id:uuid(5),pncp_controle:'10544921000151-1-9/2026'},
    ])
    expect(result).toEqual([p.id])
    expect(contratosDaVitoria(escopo,[p], [c,{...c,id:uuid(11),org_id:'b'},{...c,id:uuid(12),empresa_id:'2'},{...c,id:uuid(13),processo_id:uuid(2)}])).toEqual([{id:c.id,numero:c.numero}])
  })
  it('deduplica registros duplicados, mas preserva instrumentos distintos do mesmo processo', () => {
    const c2 = {...c,id:uuid(12),numero:'002/2026'}
    expect(contratosDaVitoria(escopo, [p,p], [c,c,c2])).toEqual([{id:c.id,numero:c.numero},{id:c2.id,numero:c2.numero}])
  })
  it('falha fechado sem processo em vez de supor pelo número; bloqueia duplicidade canônica', () => {
    expect(contratosDaVitoria(escopo, [], [c])).toEqual([])
    expect(contratosDaVitoria(escopo, [p,{...p,pncp_controle:'10544921000150-1-9/2026',id:uuid(3)}], [c])).toEqual([])
  })
})
