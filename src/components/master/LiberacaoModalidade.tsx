import { useState } from 'react'
import { Badge, Select } from '@/components/ui'
import { acessoModalidade, type ClienteModalidade, type RegraModalidade } from './liberacaoModalidadeRegras'

export function PreviaModalidade({ clientes, atual, proposta, semCadastro, indisponivel }: {
  clientes: readonly ClienteModalidade[]; atual?: RegraModalidade; proposta: RegraModalidade
  semCadastro: 'liberado'|'oculto'; indisponivel: boolean
}) {
  const [id,setId]=useState('')
  const cliente=clientes.find(c=>c.id===id)
  return <section aria-label="Prévia da liberação da modalidade" className="space-y-2 rounded-md border p-3">
    <h3 className="text-sm font-semibold">Prévia antes de salvar</h3>
    <p className="text-xs text-muted-foreground">O plano ou uma seleção avulsa basta para liberar. A prévia não muda nenhum acesso; a seleção acima só vale depois de salvar. Esta prévia mostra a regra comercial, não testa a busca.</p>
    {atual?.estado==='liberado'&&<p className="text-xs text-amber-600 dark:text-amber-300">Ao salvar Plano/cliente, quem não estiver contemplado na seleção deixa de ter acesso.</p>}
    {indisponivel ? <p role="alert" className="text-xs text-muted-foreground">Não foi possível confirmar todos os planos e clientes. Recarregue antes de salvar.</p> : <>
      <label className="block text-sm">Conferir acesso de um cliente
        <Select aria-label="Conferir acesso de um cliente" value={id} onChange={e=>setId(e.target.value)}>
          <option value="">Escolha um cliente para a prévia</option>
          {clientes.map(c=><option value={c.id} key={c.id}>{c.nome}</option>)}
        </Select>
      </label>
      {cliente&&<div aria-live="polite" className="flex flex-wrap gap-2">
        <Badge>Salvo: {acessoModalidade(atual,cliente,semCadastro)}</Badge>
        <Badge>Após salvar: {acessoModalidade(proposta,cliente,semCadastro)}</Badge>
      </div>}
    </>}
  </section>
}
