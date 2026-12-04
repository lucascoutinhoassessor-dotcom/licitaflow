import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { separarListaCaixa, URL_LISTA_CAIXA } from '@/lib/mercados'
import { Aviso, Button } from '@/components/ui'

async function gzipBase64(texto: string) {
  const fluxo = new Blob([texto]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(fluxo).arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/**
 * A CAIXA bloqueia downloads automáticos de servidores (bot manager). O master baixa a lista nacional oficial no
 * navegador, escolhe o arquivo aqui e o painel envia estado por estado; o servidor grava só o que mudou.
 */
export function ImportarCaixa() {
  const qc = useQueryClient()
  const [progresso, setProgresso] = useState<{ feitos: number; total: number; atual: string } | null>(null)
  const [resumo, setResumo] = useState<string | null>(null), [erro, setErro] = useState<string | null>(null)

  async function importar(arquivo: File) {
    setErro(null); setResumo(null)
    try {
      const texto = new TextDecoder('windows-1252').decode(await arquivo.arrayBuffer())
      const partes = separarListaCaixa(texto)
      const { data } = await supabase.auth.getSession()
      let imoveis = 0, leiloes = 0, alterados = 0
      const falhas: string[] = []
      for (const [i, p] of partes.entries()) {
        setProgresso({ feitos: i, total: partes.length, atual: p.uf })
        const r = await fetch('/api/oportunidades?acao=turso-mercado-importar', {
          method: 'POST',
          headers: { Authorization: `Bearer ${data.session?.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ uf: p.uf, gz: await gzipBase64(p.texto) }),
        })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) { falhas.push(`${p.uf} (${j.error ?? r.status})`); continue }
        imoveis += j.imoveis; leiloes += j.leiloes; alterados += j.gravados + j.removidos
      }
      setResumo(`${imoveis.toLocaleString('pt-BR')} imóveis e ${leiloes.toLocaleString('pt-BR')} leilões em ${partes.length - falhas.length} estados · ${alterados.toLocaleString('pt-BR')} anúncios novos, alterados ou retirados.`)
      if (falhas.length) setErro(`Não foi possível importar: ${falhas.join(', ')}. Tente de novo; os demais estados já foram gravados.`)
      await qc.invalidateQueries({ queryKey: ['admin-mercados'] })
      await qc.invalidateQueries({ queryKey: ['mercados-catalogo'] })
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo') } finally { setProgresso(null) }
  }

  return (
    <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
      <p className="font-medium">Atualizar a lista oficial da Caixa</p>
      <p className="text-xs text-muted-foreground">A Caixa bloqueia downloads feitos por servidores. Baixe a lista nacional no seu navegador e envie aqui (uma vez por dia ou por semana). O sistema separa por estado e grava só o que mudou.</p>
      <div className="flex flex-wrap gap-2">
        <a href={URL_LISTA_CAIXA} target="_blank" rel="noopener noreferrer"><Button tamanho="sm" variante="contorno" type="button"><Download className="h-4 w-4" />1. Baixar lista da Caixa</Button></a>
        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-input bg-card px-3.5 text-sm font-semibold hover:bg-muted has-[:disabled]:opacity-50">
          <Upload className="h-4 w-4" />2. Enviar o arquivo
          <input type="file" accept=".csv,text/csv" className="sr-only" disabled={!!progresso} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importar(f) }} />
        </label>
      </div>
      {progresso && <p className="text-xs">Enviando {progresso.atual}… {progresso.feitos} de {progresso.total} estados</p>}
      {resumo && <Aviso tipo="sucesso">{resumo}</Aviso>}
      {erro && <Aviso>{erro}</Aviso>}
    </div>
  )
}
