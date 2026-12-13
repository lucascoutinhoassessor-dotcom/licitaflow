import {expect,it,vi} from 'vitest'
import {criarCacheAtasNaVisita} from './cacheAtasNaVisita.js'
const ctrl='08109126000100-1-000286/2026'
const proposta={tipo:'grupo',numero:2,empresas:[{cnpj:'12345678000100'},{cnpj:'98765432000100'}]}
it('agrega visitas concorrentes e revalida resposta vazia após quinze minutos',async()=>{
 let time=0
 const ler=vi.fn().mockResolvedValueOnce({documentos:[],itens:[]}).mockResolvedValueOnce({documentos:[],itens:[proposta]})
 const cache=criarCacheAtasNaVisita(ler,()=>time)
 await Promise.all([cache(ctrl),cache(ctrl.replace('000286','286')),cache(ctrl)])
 expect(ler).toHaveBeenCalledTimes(1)
 time=899_000
 expect((await cache(ctrl)).dados.itens).toEqual([])
 expect((await cache(ctrl)).segundos).toBe(1)
 time=900_001
 expect((await cache(ctrl)).dados.itens).toEqual([proposta])
 expect(ler).toHaveBeenCalledTimes(2)
 time+=21_599_999
 expect((await cache(ctrl)).dados.itens).toEqual([proposta])
 expect(ler).toHaveBeenCalledTimes(2)
})
it('não repete em caso de falha durante a janela de um minuto',async()=>{
 let time=0
 const ler=vi.fn().mockRejectedValueOnce(new Error('fonte fora')).mockResolvedValue({documentos:[],itens:[]})
 const cache=criarCacheAtasNaVisita(ler,()=>time)
 await expect(cache(ctrl)).rejects.toThrow('fonte fora')
 await expect(cache(ctrl)).rejects.toThrow('fonte fora')
 expect(ler).toHaveBeenCalledTimes(1)
 time=60_001
 await expect(cache(ctrl)).resolves.toBeDefined()
 expect(ler).toHaveBeenCalledTimes(2)
})
it('recusa controle inválido antes de consultar a fonte',async()=>{
 const ler=vi.fn()
 const cache=criarCacheAtasNaVisita(ler)
 await expect(cache('08109126000100-1-000000/2026')).rejects.toMatchObject({status:400})
 expect(ler).not.toHaveBeenCalled()
})
