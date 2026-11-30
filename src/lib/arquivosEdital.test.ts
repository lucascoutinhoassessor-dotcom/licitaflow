import {describe,it,expect} from 'vitest'
import {zipSync,strToU8} from 'fflate'
import {abrirZip} from './arquivosEdital'
import {chaveDocumento} from './pdfLeitor'
describe('anexos e versões de documentos',()=>{
 it('abre PDF e outros arquivos do pacote sem caminhos externos',async()=>{const z=zipSync({'pasta/edital.pdf':strToU8('%PDF-1.7'),'proposta.txt':strToU8('Proposta'),'../fora.txt':strToU8('x')});const r=await abrirZip(z);expect(r.map(a=>a.caminho)).toEqual(['pasta/edital.pdf','proposta.txt']);expect(r[0].formato).toBe('pdf')})
 it('recusa pacotes com quantidade excessiva antes de expandir tudo',async()=>{const z=zipSync(Object.fromEntries(Array.from({length:501},(_,i)=>[`doc${i}.txt`,strToU8('x')])));await expect(abrirZip(z)).rejects.toThrow('ZIP excede')})
 it('separa anotações quando o arquivo ou a origem muda',async()=>{const a=await chaveDocumento('storage:documento-A','versao1');expect(a).toHaveLength(64);expect(await chaveDocumento('storage:documento-A','versao1')).toBe(a);expect(await chaveDocumento('storage:documento-A','versao2')).not.toBe(a);expect(await chaveDocumento('storage:documento-B','versao1')).not.toBe(a)})
})
