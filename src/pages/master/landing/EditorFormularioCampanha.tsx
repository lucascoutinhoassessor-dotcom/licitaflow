import { tiposCampo, type CampoLead, type FormularioCampanha } from '@/lib/formularioCampanha'

const campo = 'mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm'

export function EditorFormularioCampanha({ valor, salvar }: { valor: FormularioCampanha; salvar: (formulario: FormularioCampanha) => void }) {
  function alterar(item: CampoLead, mudanca: Partial<CampoLead>) {
    salvar({ ...valor, campos: valor.campos.map(outro => outro.id === item.id ? { ...outro, ...mudanca } : outro) })
  }
  return <fieldset className="space-y-4 rounded-lg border p-4">
    <legend className="px-2 font-semibold">Formulário de captação</legend>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={valor.ativo} onChange={e => salvar({ ...valor, ativo: e.target.checked })} />Ativar formulário nesta página</label>
    {valor.ativo && <>
      <label className="block text-sm">Título do formulário<input className={campo} maxLength={140} value={valor.titulo} onChange={e => salvar({ ...valor, titulo: e.target.value })} /></label>
      <label className="block text-sm">Finalidade exibida ao visitante<textarea className={campo} maxLength={500} value={valor.finalidade} onChange={e => salvar({ ...valor, finalidade: e.target.value })} /></label>
      <label className="block text-sm">Posição
        <select className={campo} value={valor.posicao} onChange={e => salvar({ ...valor, posicao: e.target.value as FormularioCampanha['posicao'] })}>
          <option value="antes-video">Antes do vídeo</option><option value="depois-video">Depois do vídeo</option>
        </select>
      </label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={valor.promocional} onChange={e => salvar({ ...valor, promocional: e.target.checked })} />Oferecer opção separada para receber promoções</label>
      <p className="text-sm text-muted-foreground">O e-mail é obrigatório para responder à solicitação e evitar registros duplicados na mesma campanha.</p>
      {valor.campos.map(item => <div key={item.id} className="space-y-2 rounded-md border p-3">
        <label className="block text-sm">Nome do campo<input className={campo} maxLength={100} value={item.rotulo} onChange={e => alterar(item, { rotulo: e.target.value })} /></label>
        <label className="block text-sm">Tipo de campo
          <select className={campo} value={item.tipo} onChange={e => alterar(item, { tipo: e.target.value as CampoLead['tipo'] })}>
            {Object.entries(tiposCampo).map(([tipo, nome]) => <option key={tipo} value={tipo}>{nome}</option>)}
          </select>
        </label>
        {item.tipo === 'selecao' && <label className="block text-sm">Opções, uma por linha
          <textarea className={campo} maxLength={1000} value={item.opcoes?.join('\n') ?? ''} onChange={e => alterar(item, { opcoes: e.target.value.split('\n') })} />
        </label>}
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex gap-2"><input type="checkbox" checked={item.obrigatorio} onChange={e => alterar(item, { obrigatorio: e.target.checked })} />Obrigatório</label>
          <button type="button" className="underline" onClick={() => salvar({ ...valor, campos: valor.campos.filter(c => c.id !== item.id) })}>Remover campo</button>
        </div>
      </div>)}
      <button type="button" className="rounded-md border px-3 py-2 text-sm disabled:opacity-50" disabled={valor.campos.length >= 15} onClick={() => salvar({
        ...valor, campos: [...valor.campos, { id: crypto.randomUUID(), rotulo: '', tipo: 'texto', obrigatorio: false }],
      })}>Adicionar campo</button>
    </>}
  </fieldset>
}
