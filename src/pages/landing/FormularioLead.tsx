import { useState, type FormEvent } from 'react'
import type { FormularioCampanha } from '@/lib/formularioCampanha'

const input = 'mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2.5 text-white'

export function FormularioLead({ slug, config, previa }: { slug: string; config: FormularioCampanha; previa: boolean }) {
  const [status, setStatus] = useState<'ocioso' | 'enviando' | 'concluido'>('ocioso')
  const [erro, setErro] = useState('')
  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    if (previa || status === 'enviando') return
    const dados = new FormData(evento.currentTarget)
    const parametros = new URLSearchParams(window.location.search)
    const origem = Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id'].flatMap(chave => {
      const valor = parametros.get(chave)
      return valor ? [[chave, valor]] : []
    }))
    setErro('')
    setStatus('enviando')
    try {
      const resposta = await fetch('/api/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          acao: 'captar_lead', campanha: slug, email: dados.get('email'), site: dados.get('site'),
          respostas: Object.fromEntries(config.campos.map(campo => [campo.id, dados.get(campo.id)])),
          origem, atendimento: dados.has('atendimento'), promocional: dados.has('promocional'),
        }),
      })
      if (!resposta.ok) throw new Error((await resposta.json().catch(() => null))?.error || 'Não foi possível enviar seus dados.')
      setStatus('concluido')
    } catch (falha) {
      setStatus('ocioso')
      setErro(falha.message)
    }
  }

  return <section id="formulario-campanha" className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-5 text-left sm:p-7">
    <h2 className="text-xl font-semibold">{config.titulo}</h2>
    {status === 'concluido' ? <p role="status" className="mt-4">Recebemos seu pedido de atendimento.</p> :
      <form onSubmit={enviar} className="mt-4 grid gap-4 text-sm">
        <label>E-mail<input className={input} name="email" type="email" autoComplete="email" required maxLength={254} /></label>
        {config.campos.map(campo => {
          const props = { name: campo.id, className: input, required: campo.obrigatorio }
          return <label key={campo.id}>{campo.rotulo}
            {campo.tipo === 'selecao' ? <select {...props}><option value="">Selecione</option>
              {campo.opcoes?.filter(Boolean).map((opcao, i) => <option key={i}>{opcao}</option>)}</select>
              : campo.tipo === 'paragrafo' ? <textarea {...props} rows={3} maxLength={500} />
              : <input {...props} type={campo.tipo === 'telefone' ? 'tel' : 'text'} maxLength={campo.tipo === 'telefone' ? 25 : 500} />}
          </label>
        })}
        <div aria-hidden="true" className="hidden"><label>Site<input name="site" tabIndex={-1} autoComplete="off" /></label></div>
        <p className="text-slate-300">{config.finalidade}</p>
        <label className="flex items-start gap-2"><input name="atendimento" type="checkbox" required />Autorizo o contato para responder a esta solicitação.</label>
        {config.promocional && <label className="flex items-start gap-2"><input name="promocional" type="checkbox" />Também quero receber comunicações promocionais.</label>}
        <button type="submit" disabled={previa || status === 'enviando'} className="justify-self-start rounded-full bg-emerald-300 px-5 py-2.5 font-semibold text-slate-950 disabled:opacity-60">
          {status === 'enviando' ? 'Enviando…' : 'Enviar solicitação'}
        </button>
        {erro && <p role="alert" className="text-red-300">{erro}</p>}
      </form>}
  </section>
}
