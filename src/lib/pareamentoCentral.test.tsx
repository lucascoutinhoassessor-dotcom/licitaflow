import {renderToStaticMarkup} from 'react-dom/server'
import {describe,expect,it,vi} from 'vitest'
import {VinculoDmAssistente} from '@/pages/app/VinculoDmAssistente'
import {PermissoesDmCentral} from '@/pages/master/PermissoesDmCentral'

const fx=vi.hoisted(()=>({data:null as unknown,rpc:vi.fn()}))
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:fx.data,isPending:false,isError:false,refetch:vi.fn()})}))
vi.mock('@/lib/supabase',()=>({supabase:{rpc:fx.rpc}}))

describe('controle local do WhatsApp individual',()=>{
 it('não libera pareamento sem transporte ou para URL injetada',()=>{
  for(const data of [
   {estado:'nao_vinculado',habilitado:false},
   {estado:'nao_vinculado',habilitado:true,whatsapp_href:'https://wa.me.evil.invalid/12345678'},
   {estado:'nao_vinculado',habilitado:true,whatsapp_href:'https://wa.me/12345678?text=segredo'}
  ]){
   fx.data=data
   const html=renderToStaticMarkup(<VinculoDmAssistente empresa="ficticia" usuario="fixture"/>)
   expect(html).toContain('indisponível')
   expect(html).not.toContain('Gerar código de vínculo')
   expect(html).not.toContain('href=')
  }
 })
 it('exibe o vínculo e sua revogação sem vazar número nem código',()=>{
  fx.data={estado:'vinculado',habilitado:true,whatsapp_href:'https://wa.me/12345678',autorizado_ate:'2027-01-01T00:00:00Z'}
  const html=renderToStaticMarkup(<VinculoDmAssistente empresa="ficticia" usuario="fixture"/>)
  expect(html).toContain('Revogar vínculo')
  expect(html).not.toContain('12345678')
  expect(fx.rpc).not.toHaveBeenCalled()
 })
 it('Master mostra habilitação separada do vínculo e histórico sem acionar o transporte',()=>{
  fx.data={permissoes:[{usuario:'ficticio',nome:'Pessoa fixture',ferramenta:'agenda',autorizado:false,painel_autorizado:false}],historico:[]}
  const html=renderToStaticMarkup(<PermissoesDmCentral empresa="ficticia"/>)
  expect(html).toContain('autorize no painel antes')
  expect(html).toContain('disabled')
  expect(html).toContain('Nenhum evento registrado')
  expect(fx.rpc).not.toHaveBeenCalled()
 })
})
