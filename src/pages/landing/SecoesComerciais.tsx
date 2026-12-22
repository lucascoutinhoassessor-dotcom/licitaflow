import type { ReactNode } from 'react'
import type { SecaoComercial } from '@/lib/modeloVsl'

export function SecoesComerciais({ secoes, acao }: { secoes: SecaoComercial[]; acao: ReactNode }) {
  return <div className="mx-auto grid w-full max-w-5xl gap-12 px-6 pb-16 pt-4 text-white">
    {secoes.filter(secao => !secao.oculta).map(secao => <section key={secao.id}
      className={secao.tipo === 'chamada'
        ? 'rounded-3xl border border-emerald-400/25 bg-gradient-to-br from-emerald-950 to-slate-900 px-6 py-10 text-center'
        : 'rounded-3xl border border-slate-800 bg-slate-900/50 px-6 py-8'}>
      <h2 className="text-pretty text-2xl font-bold tracking-tight md:text-3xl">{secao.titulo}</h2>
      {secao.texto && <p className="mt-3 whitespace-pre-line leading-relaxed text-slate-300">{secao.texto}</p>}
      {secao.tipo === 'faq' && <div className="mt-5 divide-y divide-slate-700">
        {secao.itens.map((item, i) => <details key={i} className="py-4">
          <summary className="cursor-pointer font-semibold">{item.titulo}</summary>
          <p className="mt-2 whitespace-pre-line leading-relaxed text-slate-300">{item.texto}</p>
        </details>)}
      </div>}
      {(secao.tipo === 'cards' || secao.tipo === 'comparacao') && <ul
        className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
        {secao.itens.map((item, i) => <li key={i} className="rounded-2xl border border-slate-700 bg-slate-950/75 p-5">
          <h3 className="font-semibold text-emerald-200">{item.titulo}</h3>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-300">{item.texto}</p>
        </li>)}
      </ul>}
      {secao.tipo === 'chamada' && <div className="mt-6 flex flex-col items-center gap-4">{acao}</div>}
    </section>)}
  </div>
}
