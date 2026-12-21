export interface PaginaItensPublicadosHoje {
  data: string
  itens: Array<{
    controle: string; numero: number; descricao: string | null; tipo: string | null
    orgao: string; uf: string; publicacao: string; editalHref: string
  }>
  proximo: string | null
}

/** Valida o envelope antes de mostrar texto ou construir um link navegável. */
export function lerPaginaItensPublicadosHoje(raw: unknown,dia: string):PaginaItensPublicadosHoje {
  const p=raw as PaginaItensPublicadosHoje | null
  if(!p||p.data!==dia||!Array.isArray(p.itens)||p.itens.length>20||
    (p.proximo!==null&&(typeof p.proximo!=='string'||!/^[-_a-zA-Z0-9]{8,1000}$/.test(p.proximo)||p.itens.length!==20))||
    p.itens.some(i=>!i||!/^\d{14}-1-\d+\/\d{4}$/.test(i.controle)||!Number.isSafeInteger(i.numero)||
      typeof i.editalHref!=='string'||!/^\/app\/oportunidades\/\d{14}\/\d{4}\/\d+$/.test(i.editalHref)||
      (i.descricao!==null&&typeof i.descricao!=='string')||(i.tipo!==null&&typeof i.tipo!=='string')||
      typeof i.orgao!=='string'||typeof i.uf!=='string'||typeof i.publicacao!=='string')) {
    throw new Error('Não foi possível confirmar os itens publicados.')
  }
  return p
}

