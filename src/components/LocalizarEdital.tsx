import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Hash, Info, Package, SearchX, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, Card, Select, Vazio } from '@/components/ui'
import IconePortal from '@/components/IconePortal'
import CodigoComprasnet from '@/components/CodigoComprasnet'
import { codigoComprasnet, portalCompra } from '@/lib/portais'
import { contratacaoSemDisputa, dataPncp, rotaOportunidade } from '@/lib/pncp'
import { formatarMoeda } from '@/lib/format'
import { editalDireto, localizarEditais, MAX_TERMOS, rotaEditalDireto, separarTermos, tipoTermo, validarLocalizar } from '@/lib/localizar'
import { useModulos } from '@/hooks/useModulos'
import { compraEmPortalLiberado } from '@/lib/portaisVisibilidade'
import ContagemDisputa from '@/components/ContagemDisputa'

const CHAVE = 'lf-localizar-edital'
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
type Consulta = { termos: string[]; uf: string }
function lerSalvo(): Consulta {
  try {
    const s = JSON.parse(sessionStorage.getItem(CHAVE) ?? 'null')
    if (s && Array.isArray(s.termos) && typeof s.uf === 'string') return { termos: s.termos.filter((t: unknown) => typeof t === 'string').slice(0, MAX_TERMOS), uf: s.uf }
    // Formato antigo (um termo só).
    if (s && typeof s.termo === 'string' && typeof s.uf === 'string') return { termos: separarTermos(s.termo), uf: s.uf }
  } catch { /* armazenamento indisponível */ }
  return { termos: [], uf: '' }
}

/**
 * Acha um edital pelo que o cliente já tem em mãos: número da compra, UASG, código do Compras.gov, CNPJ ou link.
 * Vários termos viram etiquetas no campo e a busca cruza todos (ex.: número 96/2026 + UASG 160122).
 */
export default function LocalizarEdital() {
  const navigate = useNavigate()
  const { estados } = useModulos()
  const [inicial] = useState(lerSalvo)
  const [termos, setTermos] = useState<string[]>(inicial.termos), [rascunho, setRascunho] = useState(''), [uf, setUf] = useState(inicial.uf)
  const [consulta, setConsulta] = useState<Consulta | null>(inicial.termos.length ? inicial : null)
  const campo = useRef<HTMLInputElement>(null)
  const q = useQuery({
    queryKey: ['localizar-edital', consulta], enabled: !!consulta && estados != null, retry: 1, staleTime: 5 * 60_000,
    queryFn: ({ signal }) => localizarEditais(consulta!.termos, consulta!.uf, signal),
  })
  /** Transforma o texto em etiquetas (validando cada uma) e devolve a lista nova. */
  function oficializar(texto: string, atuais = termos): string[] {
    const novos = separarTermos(texto)
    const validos: string[] = []
    for (const t of novos) {
      const erro = validarLocalizar(t)
      if (erro) { toast.error(`"${t}": ${erro}`); continue }
      if (!atuais.includes(t) && !validos.includes(t)) validos.push(t)
    }
    const lista = [...atuais, ...validos]
    if (lista.length > MAX_TERMOS) toast.error(`Use no máximo ${MAX_TERMOS} termos.`)
    return lista.slice(0, MAX_TERMOS)
  }
  function digitar(valor: string) {
    // Ao digitar ";" ou "," o que veio antes vira etiqueta; o resto continua no campo.
    if (/[;,\n]/.test(valor)) {
      const partes = valor.split(/[;,\n]/)
      const resto = partes.pop() ?? ''
      setTermos(oficializar(partes.join(';')))
      setRascunho(resto.trimStart())
    } else setRascunho(valor)
  }
  function teclar(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !rascunho && termos.length) { e.preventDefault(); setTermos((t) => t.slice(0, -1)) }
  }
  function colar(e: ClipboardEvent<HTMLInputElement>) {
    const texto = e.clipboardData.getData('text')
    if (!/[;,\n]/.test(texto)) return
    e.preventDefault()
    setTermos(oficializar(texto))
  }
  function localizar(e: FormEvent) {
    e.preventDefault()
    const lista = rascunho.trim() ? oficializar(rascunho) : termos
    setTermos(lista); setRascunho('')
    if (!lista.length) { toast.error(validarLocalizar('') ?? 'Informe um número.'); return }
    // Nº de controle ou link do PNCP sozinho abre o edital direto, mesmo que ainda não esteja no catálogo.
    const direto = lista.length === 1 ? editalDireto(lista[0]) : null
    if (direto) { navigate(rotaEditalDireto(direto)); return }
    const nova = { termos: lista, uf }
    try { sessionStorage.setItem(CHAVE, JSON.stringify(nova)) } catch { /* armazenamento indisponível */ }
    if (JSON.stringify(nova) === JSON.stringify(consulta)) void q.refetch(); else setConsulta(nova)
  }
  const lista = (q.data?.data ?? []).filter(c=>compraEmPortalLiberado(c,estados)), total = lista.length
  return <>
    <Card className="mb-5 p-4">
      <form onSubmit={localizar} className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div onClick={() => campo.current?.focus()} className="flex min-h-10 min-w-0 flex-1 cursor-text flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 focus-within:ring-2 focus-within:ring-ring">
            <Hash className="h-4 w-4 shrink-0 text-muted-foreground" />
            {termos.map((t) => <span key={t} className="inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-500/50 bg-emerald-500/15 py-0.5 pl-2.5 pr-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              <span className="text-[10px] font-medium uppercase tracking-wide opacity-70">{tipoTermo(t)}</span>
              <span className="truncate">{t}</span>
              <button type="button" aria-label={`Tirar ${t}`} onClick={(e) => { e.stopPropagation(); setTermos((x) => x.filter((y) => y !== t)) }} className="inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-emerald-500/25"><X className="h-3.5 w-3.5" /></button>
            </span>)}
            <input ref={campo} aria-label="Número do edital" className="min-w-[8rem] flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
              placeholder={termos.length ? 'Mais um termo (opcional)' : 'Ex.: 90012/2026; UASG 160000; CNPJ do órgão ou link do PNCP'}
              value={rascunho} maxLength={200} onChange={(e) => digitar(e.target.value)} onKeyDown={teclar} onPaste={colar} /></div>
          <Select className="sm:w-44" aria-label="UF" value={uf} onChange={(e) => setUf(e.target.value)}><option value="">Todas as UFs</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select>
          <Button type="submit" carregando={q.isFetching}>Localizar</Button>
        </div>
      </form>
    </Card>
    <div className="mb-4 flex gap-2.5 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
      <Info className="mt-0.5 h-4 w-4 shrink-0" />
      <p>Aceita o <strong>número da compra</strong> (com ou sem o ano, ex.: 90012/2026), a <strong>UASG</strong> (6 dígitos), o <strong>código completo do Compras.gov</strong> (17 dígitos), o <strong>CNPJ do órgão</strong> e o <strong>número de controle ou link do PNCP</strong>, que abre o edital direto. <strong>Combine termos</strong> separando por ";" ou "," (ex.: 96/2026; 160122): cada um vira uma etiqueta e a busca traz só os editais que batem com todos. Cobre os editais abertos e os encerrados há até 30 dias.</p>
    </div>
    {consulta && <div role="status" aria-live="polite" className="mb-4">
      {q.isFetching ? <p className="text-sm text-muted-foreground">Localizando...</p>
        : q.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive"><p>{q.error.message}</p><Button tamanho="sm" variante="contorno" onClick={() => q.refetch()}>Tentar novamente</Button></div>
        : <p className="text-sm font-medium">{total} {total === 1 ? 'edital encontrado' : 'editais encontrados'}{total > lista.length ? ` · mostrando os ${lista.length} mais recentes` : ''}</p>}
    </div>}
    {consulta && !q.isFetching && !q.isError && lista.length === 0
      ? <Vazio icone={SearchX} titulo="Nenhum edital com esse número" texto="Confira o número e o ano, tente sem a UF ou cole o link do edital no PNCP." />
      : <div className="space-y-3">{lista.map((c) => {
        const modalidade = c.modalidadeNome?.trim() || (c.modalidadeId === 9 ? 'Inexigibilidade' : c.modalidadeId === 8 ? 'Dispensa' : 'Modalidade não informada')
        const direta = contratacaoSemDisputa(c.modalidadeId, modalidade, c.modoDisputaId)
        const prazo = dataPncp(c.dataEncerramentoProposta)
        const encerrado = !!prazo && Date.parse(prazo) < Date.now()
        return <Card key={c.numeroControlePNCP} className="p-4">
          <h2 className="line-clamp-2 break-words text-sm font-semibold sm:text-base"><Link to={rotaOportunidade(c)} state={{ compra: c }} className="text-sky-700 underline-offset-2 hover:underline dark:text-sky-300">{modalidade} Nº {codigoComprasnet(c)?.numero ?? `${c.numeroCompra}/${c.anoCompra}`} – {c.orgaoEntidade.razaoSocial} / {c.unidadeOrgao.ufSigla}</Link></h2>
          <p className="mt-1 line-clamp-2 break-words text-sm text-muted-foreground">{c.objetoCompra}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Badge cor={direta || !prazo || encerrado ? 'neutro' : 'verde'}>{direta ? 'Contratação direta' : !prazo ? 'Prazo não informado' : encerrado ? 'Sessão encerrada' : 'Recebendo propostas'}</Badge>
            <Badge>{c.valorTotalEstimado ? formatarMoeda(c.valorTotalEstimado) : 'Valor não divulgado'}</Badge>
            <Badge className="gap-1.5"><IconePortal id={portalCompra(c)[0]} nome={portalCompra(c)[1]} />{portalCompra(c)[1]}</Badge>
            <CodigoComprasnet compra={c} />
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
            <div>{!direta && prazo && <ContagemDisputa data={c.dataEncerramentoProposta} />}</div>
            <Link to={`${rotaOportunidade(c)}#${direta ? 'contratacao' : 'itens'}`} state={{ compra: c }} className="inline-flex h-8 items-center gap-2 rounded-full border border-input bg-card px-3.5 text-sm font-semibold hover:bg-muted"><Package className="h-4 w-4" />{direta ? 'Ver documentos e resultado' : 'Ver itens'}</Link>
          </div>
        </Card>
      })}</div>}
  </>
}
