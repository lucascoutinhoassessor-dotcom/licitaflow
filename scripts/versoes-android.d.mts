export function metadadosPainel(gradle: string, env?: Record<string, string | undefined>, raiz?: string): {
  revisao: string | null
  apps: Record<'licitaforce' | 'sentinela', { codigo: number; nome: string } | null>
}
