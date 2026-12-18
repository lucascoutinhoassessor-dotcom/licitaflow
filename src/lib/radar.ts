import { rotaOportunidade, type CompraPNCP } from './pncp'
import { codigoComprasnet, portalCompra, urlOrigem } from './portais'
import type { LimiteIA } from './agentesIA'

export interface EmpresaRadar {
  empresa_id: string; razao_social: string; nome_fantasia: string | null; uf: string | null; palavras_chave: string[]
  monitorada: boolean; motivo: string | null; ultima_busca: string | null; ultima_novas: number | null; pendentes: number
}
export interface ResumoRadar { liberado: boolean; limite: LimiteIA; empresas: EmpresaRadar[] }
export interface PerfilRadar {
  empresa_id: string; org_id: string; ativo: boolean; excluir: string[]; ufs: string[]; modalidades: number[]
  valor_min: number | null; valor_max: number | null; antecedencia_horas: number
  // Adição ao funil (ausentes antes da migração 20261218120000).
  modo?: ModoRadar; compat_min?: number; limite_dia?: number; etapa_inicial?: string; coluna_inicial?: string | null; automacao_autorizada_em?: string | null
}
export type ModoRadar = 'manual' | 'semiautomatico' | 'automatico'
export type VisaoRadar = 'todas' | 'nova' | 'recomendada' | 'adicionada' | 'arquivada' | 'excluida'
export const VISOES_RADAR: { id: VisaoRadar; rotulo: string }[] = [
  { id: 'nova', rotulo: 'Novas' }, { id: 'recomendada', rotulo: 'Recomendadas' }, { id: 'todas', rotulo: 'Todas' },
  { id: 'adicionada', rotulo: 'No funil' }, { id: 'arquivada', rotulo: 'Arquivadas' }, { id: 'excluida', rotulo: 'Lixeira' },
]
export interface ResultadoAcaoRadar { processados: number; falhas: { id: number; motivo: string }[] }
/** Texto do resultado de uma ação em massa: quantas deram certo e por que as outras falharam. */
export function textoResultado(r: ResultadoAcaoRadar, verbo: string): { ok: string; falhas: string | null } {
  const motivos = new Map<string, number>()
  for (const f of r.falhas) motivos.set(f.motivo, (motivos.get(f.motivo) ?? 0) + 1)
  return {
    ok: `${r.processados} oportunidade(s) ${verbo}.`,
    falhas: r.falhas.length ? `${r.falhas.length} não ${r.falhas.length === 1 ? 'foi processada' : 'foram processadas'}: ${[...motivos].map(([m, n]) => `${m} (${n})`).join('; ')}.` : null,
  }
}
export interface SugestaoRadar {
  id: number; org_id: string; empresa_id: string; controle: string; objeto: string | null; orgao: string | null; uf: string | null
  modalidade: number | null; valor: number | null; publicacao: string | null; encerramento: string | null; pontuacao: number
  motivos: string[]; compra: CompraPNCP | null; status: 'nova' | 'adicionada' | 'descartada' | 'arquivada' | 'excluida'; processo_id: string | null; created_at: string
  status_anterior?: string | null; arquivado_em?: string | null; excluido_em?: string | null; recomendada?: boolean; adicionada_auto?: boolean; compat_min?: number
}

/** O controle PNCP identifica o edital, mas seu sequencial não é o número da compra. */
export function identificacaoRadar({ compra, controle }: Pick<SugestaoRadar, 'compra' | 'controle'>) {
  const pncp = controle.trim() || compra?.numeroControlePNCP?.trim() || ''
  const id = /^(\d{14})-1-0*(\d+)\/(\d{4})$/.exec(pncp)
  const rota = id
    ? rotaOportunidade({ orgaoEntidade: { cnpj: id[1], razaoSocial: '' }, anoCompra: Number(id[3]), sequencialCompra: Number(id[2]) })
    : null
  const origem = compra ? urlOrigem(compra) : null
  const ehComprasnet = !!(origem && compra && portalCompra({ ...compra, usuarioNome: undefined })[0] === 'comprasnet')
  const codigo = compra && ehComprasnet ? codigoComprasnet(compra) : null
  const numero = codigo?.numero || compra?.numeroCompra?.trim() || null
  const processo = compra?.processo?.trim() || null
  const portal = compra ? portalCompra(compra) : null
  return { pncp, rota, numero, processo: processo !== numero ? processo : null, comprasnet: codigo ? compra : null,
    portal: portal && portal[0] !== 'outros' ? portal[1] : null }
}

/** Aderência pela pontuação: alta (objeto cita várias palavras), média (objeto ou itens) ou baixa (só complemento). */
export function aderencia(pontos: number): { rotulo: string; cor: 'verde' | 'azul' | 'neutro' } {
  if (pontos >= 70) return { rotulo: 'Aderência alta', cor: 'verde' }
  if (pontos >= 40) return { rotulo: 'Aderência média', cor: 'azul' }
  return { rotulo: 'Aderência baixa', cor: 'neutro' }
}

/** Texto da lista de palavras: "papel, toner; cartucho" → ["papel", "toner", "cartucho"] (sem repetidas, até 30). */
export function lerPalavras(texto: string): string[] {
  const vistas = new Set<string>()
  const saida: string[] = []
  for (const p of texto.split(/[,;\n]/).map((x) => x.trim().replace(/\s+/g, ' ')).filter((x) => x.length >= 2)) {
    const k = p.toLowerCase()
    if (vistas.has(k)) continue
    vistas.add(k)
    saida.push(p.slice(0, 60))
  }
  return saida.slice(0, 30)
}

/** Valor em reais digitado ("50.000,00", "50000") → número; vazio → null; inválido → undefined. */
export function lerValor(texto: string): number | null | undefined {
  const t = texto.trim()
  if (!t) return null
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(t) && !/^\d+\.\d{1,2}$/.test(t)) return undefined
  const n = Number(t.includes(',') || /^\d{1,3}(?:\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

/** "Faltam 3 dias", "Falta 1 dia", "Encerra hoje". */
export function faltam(iso: string | null, agora = Date.now()) {
  if (!iso) return ''
  const dias = Math.floor((Date.parse(iso) - agora) / 864e5)
  if (dias <= 0) return 'Encerra hoje'
  return dias === 1 ? 'Falta 1 dia' : `Faltam ${dias} dias`
}

/** Link da sugestão: abre o Radar já na organização, na empresa e na sugestão (o mesmo formato do e-mail do Radar). */
export function linkSugestao(s: Pick<SugestaoRadar, 'id' | 'org_id' | 'empresa_id'>) {
  return `/app/agentes/radar?${new URLSearchParams({ org: s.org_id, empresa: s.empresa_id, sugestao: String(s.id) })}`
}
