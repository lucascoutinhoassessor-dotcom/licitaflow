import { tiposSecao, type SecaoComercial, type TipoSecao } from '@/lib/modeloVsl'

const campo = 'mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm'
const botao = 'rounded-md border px-3 py-2 text-sm disabled:opacity-40'

export function EditorSecoesComerciais({ secoes, alterar }: { secoes: SecaoComercial[]; alterar: (secoes: SecaoComercial[]) => void }) {
  function atualizar(id: string, dados: Partial<SecaoComercial>) {
    alterar(secoes.map(secao => secao.id === id ? { ...secao, ...dados } : secao))
  }

  function mover(indice: number, direcao: number) {
    const novaOrdem = [...secoes]
    const [secao] = novaOrdem.splice(indice, 1)
    novaOrdem.splice(indice + direcao, 0, secao)
    alterar(novaOrdem)
  }

  return <fieldset className="space-y-4 rounded-lg border p-4">
    <legend className="px-2 font-semibold">Seções comerciais</legend>
    {secoes.map((secao, i) => <details key={secao.id} className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium">{secao.titulo || tiposSecao[secao.tipo]}{secao.oculta && ' (oculta)'}</summary>
      <div className="mt-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={botao} disabled={i === 0} onClick={() => mover(i, -1)}>Mover para cima</button>
          <button type="button" className={botao} disabled={i === secoes.length - 1} onClick={() => mover(i, 1)}>Mover para baixo</button>
          <button type="button" className={botao} onClick={() => alterar([...secoes.slice(0, i + 1), { ...secao, id: crypto.randomUUID() }, ...secoes.slice(i + 1)])}>Duplicar seção</button>
          <button type="button" className={botao} onClick={() => atualizar(secao.id, { oculta: !secao.oculta })}>{secao.oculta ? 'Exibir' : 'Ocultar'}</button>
          <button type="button" className={botao} onClick={() => alterar(secoes.filter(item => item.id !== secao.id))}>Remover do rascunho</button>
        </div>
        <label className="block text-sm">Título da seção<input className={campo} maxLength={200} value={secao.titulo} onChange={e => atualizar(secao.id, { titulo: e.target.value })} /></label>
        <label className="block text-sm">Texto da seção<textarea className={campo} maxLength={2500} rows={3} value={secao.texto} onChange={e => atualizar(secao.id, { texto: e.target.value })} /></label>
        {['cards', 'comparacao', 'faq'].includes(secao.tipo) && <>
          {secao.itens.map((item, j) => <div key={j} className="grid gap-2 rounded-md border p-3">
            <label className="text-sm">{secao.tipo === 'faq' ? 'Pergunta' : 'Título do item'}
              <input className={campo} maxLength={180} value={item.titulo} onChange={e => atualizar(secao.id, { itens: secao.itens.map((outro, indice) => indice === j ? { ...outro, titulo: e.target.value } : outro) })} />
            </label>
            <label className="text-sm">{secao.tipo === 'faq' ? 'Resposta' : 'Texto do item'}
              <textarea className={campo} maxLength={1400} value={item.texto} onChange={e => atualizar(secao.id, { itens: secao.itens.map((outro, indice) => indice === j ? { ...outro, texto: e.target.value } : outro) })} />
            </label>
            <button type="button" className={botao + ' justify-self-start'} onClick={() => atualizar(secao.id, { itens: secao.itens.filter((_, indice) => indice !== j) })}>Remover item</button>
          </div>)}
          <button type="button" className={botao} onClick={() => atualizar(secao.id, { itens: [...secao.itens, { titulo: '', texto: '' }] })}>Adicionar item</button>
        </>}
      </div>
    </details>)}
    <label className="block text-sm font-medium">Adicionar seção
      <select className={campo} value="" onChange={e => {
        const tipo = e.target.value as TipoSecao
        if (tipo) alterar([...secoes, { id: crypto.randomUUID(), tipo, titulo: '', texto: '', itens: [] }])
      }}>
        <option value="">Escolha um tipo</option>
        {Object.entries(tiposSecao).map(([tipo, rotulo]) => <option key={tipo} value={tipo}>{rotulo}</option>)}
      </select>
    </label>
  </fieldset>
}
