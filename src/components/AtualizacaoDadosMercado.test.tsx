import {describe,it,expect,vi} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
const r=vi.hoisted(()=>({q:null as unknown,h:null as unknown,mutacao:null as unknown}))
vi.mock('@tanstack/react-query',()=>({
  useQuery:({queryKey}:{queryKey:string[]})=>queryKey[0].includes("historico") ? (r.h??{data:null,isError:false}) : r.q,useQueryClient:()=>({invalidateQueries:()=>{}}),
  useMutation:()=>({mutate:()=>{},data:r.mutacao,isPending:false,isError:false}),
}))
vi.mock('@/lib/supabase',()=>({supabase:{}}))
import AtualizacaoDadosMercado from './AtualizacaoDadosMercado'
const html=()=>renderToStaticMarkup(<AtualizacaoDadosMercado/>)
describe('controles da carga independente no Master',()=>{
 it('exibe dois controles indisponíveis quando não há worker e mantém os horários',()=>{
  r.q={data:null,isError:false};r.mutacao=null
  const txt=html()
  expect(txt).toContain('Este botão não mexe em Oportunidades')
  expect(txt).toContain('Histórico de preços')
  expect(txt).toContain('Análise de empresas')
  expect(txt).toContain('7h, 10h, 13h, 16h, 19h, 22h e 1h da madrugada')
  expect(txt).toContain('quadros do panorama')
  expect(txt).toContain('busca por produto ou serviço')
  expect(txt.match(/disabled=""/g)).toHaveLength(2)
 })
 it('bloqueia duplicata em andamento e só anuncia automática ativa se worker responder',()=>{
  r.q={data:{bases:[
   {base:'pca',automatico:true,worker_disponivel:false},
   {base:'homologadas',automatico:true,worker_disponivel:true,
     pedido:{id:'ok',origem:'manual',estado:'em_andamento',solicitado_em:'2026-12-09T15:00:00Z'}},
  ]},isError:false}
  r.mutacao=null
  const txt=html()
  expect(txt).toContain('Carga em andamento')
  expect(txt.match(/Automática ativa/g)).toHaveLength(1)
  expect(txt.match(/disabled=""/g)).toHaveLength(1)
 })
 it('não mantém mensagem de fila depois de concluído',()=>{
  r.q={data:{bases:[{base:'homologadas',automatico:false,worker_disponivel:true,
    pedido:{id:'ok',origem:'manual',estado:'concluida',solicitado_em:'2026-12-09T15:00:00Z'}}]},isError:false}
  r.mutacao={acao:'agendada',pedido:'ok'}
  const txt=html()
  expect(txt).toContain('Carga validada e disponível. As telas mostram a versão nova em até 3 minutos.')
  // One copy of the mutation is injected in each panel by the shared test mock.
  expect(txt.split('Atualizar base agora: Compras homologadas')[1]?.split('Contratações futuras')[0]).not.toContain('Pedido registrado')
 })
})

it('mantém cinco horários separados da rodada manual e da publicação de versão',()=>{
  r.q={data:{bases:[{base:'homologadas',automatico:true,worker_disponivel:true,ultimo_sucesso:null,pedido:{
    id:'mais-recente',origem:'manual',estado:'concluida',motivo:'sem_alteracao',solicitado_em:'2026-12-10T16:56:47Z',
  }}]},isError:false}
  r.h={data:{dia:'2026-12-10',hoje:'2026-12-10',bases:[{base:'homologadas',automaticas:[
    {hora:7,sem_registro:'nenhum_pedido',pedido:null},
    {hora:10,sem_registro:null,pedido:{estado:'concluida',motivo:'sem_alteracao',encerrado_em:'2026-12-10T13:01:02Z'}},
    {hora:13,sem_registro:null,pedido:{estado:'falhou',motivo:'fonte',encerrado_em:'2026-12-10T16:00:48Z'}},
    {hora:16,sem_registro:'ainda_nao',pedido:null},{hora:19,sem_registro:'ainda_nao',pedido:null},
  ],manuais:[{estado:'concluida',motivo:'sem_alteracao',solicitado_em:'2026-12-10T16:56:47Z',encerrado_em:'2026-12-10T16:56:55Z'}]}]},isError:false}
  r.mutacao=null
  const h=html()
  expect(h).toContain('Rodadas automáticas')
  expect(h).toContain('Rodadas manuais')
  expect(h).toContain('10:01:02')
  expect(h).toContain('13:56:55')
  expect(h).toContain('Sem rodada registrada')
  expect(h).toContain('Horário ainda não chegou')
  expect(h).toContain('Falhou: fonte indisponível')
  expect(h).toContain('Ainda não houve publicação de uma nova versão')
  expect(h).toContain('2026-11-11')
  r.h=null
})

it('mantém o controle manual quando o novo histórico está indisponível',()=>{
  r.q={data:{bases:[{base:'homologadas',automatico:true,worker_disponivel:false}]},isError:false}
  r.h={isError:true,error:new Error('Histórico de rodadas indisponível no momento.')}
  r.mutacao=null
  const h=html()
  expect(h).toContain('Histórico de rodadas indisponível no momento.')
  expect(h).toContain('Agenda ligada · coletor sem sinal recente')
  expect(h.match(/disabled=""/g)).toHaveLength(1)
  r.h=null
})

it('preserva a última versão numa falha transitória de status e bloqueia nova carga até reconectar',()=>{
  r.q={data:{bases:[{base:'homologadas',automatico:true,worker_disponivel:true,
    ultimo_sucesso:'2026-12-15T10:00:21Z',linhas:64948}]},isError:true,error:new Error('Consulta indisponível')}
  r.h=null;r.mutacao=null
  const h=html()
  expect(h).toContain('Exibindo o último estado confirmado')
  expect(h).toContain('64.948')
  expect(h).toContain('15/12/2026')
  expect(h.match(/disabled=""/g)).toHaveLength(2)
})
