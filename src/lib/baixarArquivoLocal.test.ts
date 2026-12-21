import {afterEach, describe, expect, it, vi} from 'vitest'
import {revogarUrlLocalDepois, solicitarDownloadLocal} from './baixarArquivoLocal'

afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('download local de planilhas',()=>{
  it('solicita por um link anexado ao DOM e o remove sem revogar o arquivo',()=>{
    let anexado=false
    const a={href:'',download:'',hidden:false,click:vi.fn(()=>expect(anexado).toBe(true)),remove:vi.fn(()=>{anexado=false})}
    const appendChild=vi.fn(()=>{anexado=true})
    vi.stubGlobal('document',{createElement:vi.fn(()=>a),body:{appendChild}})
    solicitarDownloadLocal('blob:arquivo','orcamento.xlsx')
    expect(a.href).toBe('blob:arquivo')
    expect(a.download).toBe('orcamento.xlsx')
    expect(a.click).toHaveBeenCalledOnce()
    expect(a.remove).toHaveBeenCalledOnce()
  })

  it('mantém o blob disponível para leitura assíncrona antes de liberar',()=>{
    vi.useFakeTimers()
    const revogar=vi.fn()
    vi.stubGlobal('window',{setTimeout})
    vi.stubGlobal('URL',{revokeObjectURL:revogar})
    revogarUrlLocalDepois('blob:arquivo')
    vi.advanceTimersByTime(2_000)
    expect(revogar).not.toHaveBeenCalled()
    vi.advanceTimersByTime(58_000)
    expect(revogar).toHaveBeenCalledWith('blob:arquivo')
  })
})
