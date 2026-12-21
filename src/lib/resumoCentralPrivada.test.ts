import {describe,expect,it} from 'vitest'
import {resumirConsultaCentral as resumo} from './resumoCentralPrivada'
describe('respostas diretas no painel autenticado',()=>{
 it('renderiza progresso real com período e não inventa contagem',()=>{
  expect(resumo('metas',{estado:'consultado',lista:[{titulo:'Propostas do mês',feito:'2',alvo:'4',periodo:'mes',segredo:'oculto'}]},'Metas')).toContain('Propostas do mês: 2 de 4 neste mês')
  expect(resumo('metas',{estado:'negada',lista:[{titulo:'Dado não autorizado'}]},'Metas')).not.toContain('Dado não autorizado')
  expect(resumo('metas',{estado:'recorte_nao_disponivel'},'Metas')).toContain('organização')
 })
 it('distingue faturas a vencer de dinheiro recebido',()=>{
  const r=resumo('projecoes',{estado:'consultado',financeiro:{recebido:12,previsto:32,atrasado:14}},'Projeção')
  expect(r).toContain('12,00'); expect(r).toContain('32,00'); expect(r).toContain('garantia')
  expect(resumo('projecoes',{estado:'consultado',financeiro:{recebido:0,previsto:0,atrasado:0}},'Projeção')).toContain('Não há valores registrados')
 })
 it('só resume campos conhecidos, diferencia consulta vazia de permissão negada',()=>{
  expect(resumo('certidoes',{estado:'consultado',lista:[{nome:'Federal',validade:'2026-12-25',outro:'segredo'}]},'Certidões')).toContain('Federal, validade 25/12/2026')
  expect(resumo('certidoes',{estado:'consultado',lista:[]},'Certidões')).toContain('Não encontrei')
  expect(resumo('certidoes',{estado:'negada'},'Certidões')).toContain('confirmar seu acesso')
 })
})
