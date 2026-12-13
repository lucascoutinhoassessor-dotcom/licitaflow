import type { CompraPNCP } from './pncp'

export const PORTAIS = [
  ['comprasnet', 'Comprasnet', ['compras.gov.br','comprasnet.gov.br','serpro.gov.br'], ['compras.gov.br','comprasnet']],
  ['pcp', 'Portal de Compras Públicas', ['portaldecompraspublicas.com.br'], ['portal de compras publicas']],
  ['licitacoes-e', 'Licitações-e', ['licitacoes-e.com.br'], ['licitacoes-e']],
  ['caixa', 'Licitações Caixa', ['licitacoes.caixa.gov.br', 'licitacoes1.caixa.gov.br'], ['licitacoes caixa','caixa economica federal']],
  ['banrisul', 'Banrisul', ['banrisul.com.br','pregaobanrisul.com.br'], ['banrisul']],
  ['rs', 'Compras RS', ['compras.rs.gov.br'], ['compras rs']],
  ['bahia', 'Compras Bahia', ['comprasnet.ba.gov.br'], ['compras bahia','bahia secretaria da administracao']],
  ['amazonas', 'Compras Amazonas', ['e-compras.am.gov.br'], ['compras amazonas']],
  ['goias', 'Comprasnet Goiás', ['comprasnet.go.gov.br','sislog.go.gov.br'], ['comprasnet goias','sislog']],
  ['rj', 'Compras RJ', ['compras.rj.gov.br'], ['compras rj','siga rj']],
  ['recife', 'Compras Recife', ['recife.pe.gov.br'], ['compras recife']],
  ['licitanet', 'Licitanet', ['licitanet.com.br'], ['licitanet']],
  ['bll', 'BLL Compras', ['bll.org.br','bllcompras.com'], ['bll compras','bolsa de licitacoes e leiloes']],
  ['elic', 'Portal e-LIC · Santa Catarina', ['elic.sc.gov.br','portaldecompras.sc.gov.br'], ['e-lic','compras santa catarina','secretaria de estado da administracao de santa catarina']],
  ['procergs', 'Procergs', ['procergs.com.br','procergs.rs.gov.br'], ['procergs']],
  ['mg', 'Compras Minas Gerais', ['compras.mg.gov.br'], ['compras minas gerais']],
  ['banpara', 'Banpará', ['banpara.b.br'], ['banpara']],
  ['pe', 'PE Integrado', ['peintegrado.pe.gov.br'], ['pe integrado','secretaria de administracao do estado de pernambuco']],
  ['bnc', 'BNC', ['bnc.org.br'], ['bolsa nacional de compras','bnc']],
  // Iguais aos de server/turso-regras.js (acrescentados em 28/11/2026).
  ['bbmnet', 'BBMNET', ['bbmnet.com.br'], ['bbmnet']],
  ['licitardigital', 'Licitar Digital', ['licitardigital.com.br'], ['licitar digital']],
  ['ammlicita', 'AMM Licita', ['ammlicita.org.br'], ['amm licita']],
  ['parana', 'Compras Paraná', ['compras.pr.gov.br','comprasparana.pr.gov.br'], ['seap-pr','administracao e da previdencia do estado do parana']],
  ['ceara', 'Compras Ceará', ['compras.ce.gov.br','licitacoes.ce.gov.br'], ['planejamento e gestao do ceara']],
  ['fortaleza', 'Compras Fortaleza', ['compras.sepog.fortaleza.ce.gov.br'], ['prefeitura municipal de fortaleza']],
  ['paraiba', 'Central de Compras PB', ['centraldecompras.pb.gov.br'], ['central de compras da paraiba']],
  ['para', 'Compras Pará', ['compras.pa.gov.br'], ['compras para']],
  ['sergipe', 'Compras Sergipe', ['comprasnet.se.gov.br','aracajucompras.se.gov.br'], ['compras sergipe']],
  ['licitamais', 'Licita+Brasil', ['licitamaisbrasil.com.br'], ['licita + brasil','licita mais brasil']],
  ['municipais', 'Sistemas de prefeituras (IPM, Betha, Elotech…)', ['licitapp.com.br','dcfiorilli.com.br','balkertecnologia.com.br','emunicipio.com.br','gp.srv.br','slicx.com.br','agilicloud.com.br'],
    ['ipm sistemas','elotech','smarapd','az informatica','e & l producoes','betha sistemas','governancabrasil','conam consultoria','publica tecnologia',
      'megasoft','equiplano','j brasil sistemas','fiorilli','tecnosweb','embras','startgov','prodata informatica','sh3 informatica','top down consultoria','br conectado',
      'instituto municipal de administracao publica','ibdm modernizacao','planejar consultores','digifred','contass','elmar tecnologia','abase sistemas','memory projetos','hlh assessoria','3tecnos','sonner sistemas','novoserv','4r tecnologia','sisvetor','instar tecnologia','govtec','gcaspp','tche informatica','system desenvolvimento','sigep','assesi','eddydata','contratosgov','publicenter','coplan','slicx','agili software','procede bahia','empro tecnologia','licitacon','centi']],
  ['outros', 'Outros portais', [], []],
] as const
export const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export function urlOrigem(c: CompraPNCP): string | null {
  try { const u = new URL(c.linkSistemaOrigem ?? ''); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null } catch { return null }
}
export function portalCompra(c: CompraPNCP) {
  const origem = urlOrigem(c), host = origem ? new URL(origem).hostname : ''
  // URL do edital tem precedência sobre o nome do publicador, que pode atender vários portais.
  return PORTAIS.find(p => p[2].some(d => host === d || host.endsWith(`.${d}`)))
    ?? PORTAIS.flatMap(p=>p[3].map(n=>({p,n}))).sort((a,b)=>b.n.length-a.n.length).find(({n})=>normalizar(c.usuarioNome??'').includes(n))?.p
    ?? PORTAIS[PORTAIS.length - 1]
}

/**
 * UASG e número completo da compra no Compras.gov (ComprasNet), como o fornecedor digita ao cadastrar a proposta.
 * Vêm do código da compra no link do edital: UASG (6) + modalidade (2) + número (5) + ano (4), ex.: 168008 05 00283 2026.
 */
export function codigoComprasnet(c: Pick<CompraPNCP, 'linkSistemaOrigem'>): { uasg: string; numero: string } | null {
  let codigo = ''
  try { codigo = new URL(c.linkSistemaOrigem ?? '').searchParams.get('compra') ?? '' } catch { return null }
  const m = /^(\d{6})(\d{2})(\d{5})(\d{4})$/.exec(codigo)
  return m ? { uasg: m[1], numero: `${m[3]}/${m[4]}` } : null
}

export function rotuloPortal(portal: string | null | undefined) {
  return portal?.trim().toUpperCase() === 'PNCP' ? 'Fonte oficial de compras' : portal
}

/** Domínio usado para o ícone de cada portal e endereços diretos conhecidos (conferidos em 20/11/2026). */
const ICONES: Record<string, { dominio: string; direto?: string }> = {
  comprasnet: { dominio: 'www.gov.br' }, pcp: { dominio: 'portaldecompraspublicas.com.br' }, 'licitacoes-e': { dominio: 'www.licitacoes-e.com.br' },
  caixa: { dominio: 'www.caixa.gov.br' }, banrisul: { dominio: 'www.banrisul.com.br' }, rs: { dominio: 'www.compras.rs.gov.br' },
  bahia: { dominio: 'www.comprasnet.ba.gov.br' }, amazonas: { dominio: 'www.e-compras.am.gov.br', direto: 'https://www.e-compras.am.gov.br/favicon.ico' },
  goias: { dominio: 'www.comprasnet.go.gov.br', direto: 'https://www.comprasnet.go.gov.br/favicon.ico' }, rj: { dominio: 'compras.rj.gov.br' },
  recife: { dominio: 'www.recife.pe.gov.br' }, licitanet: { dominio: 'licitanet.com.br' }, bll: { dominio: 'bllcompras.com' },
  elic: { dominio: 'www.portaldecompras.sc.gov.br' }, procergs: { dominio: 'www.procergs.rs.gov.br' }, mg: { dominio: 'www.compras.mg.gov.br' },
  banpara: { dominio: 'www.banpara.b.br' }, pe: { dominio: 'www.pe.gov.br' }, bnc: { dominio: 'bnccompras.com' },
  bbmnet: { dominio: 'bbmnet.com.br' }, licitardigital: { dominio: 'licitardigital.com.br' }, ammlicita: { dominio: 'ammlicita.org.br' },
  parana: { dominio: 'www.comprasparana.pr.gov.br' }, ceara: { dominio: 'www.seplag.ce.gov.br' }, fortaleza: { dominio: 'www.fortaleza.ce.gov.br' },
  paraiba: { dominio: 'www.centraldecompras.pb.gov.br' }, para: { dominio: 'www.compras.pa.gov.br' }, sergipe: { dominio: 'www.comprasnet.se.gov.br' }, licitamais: { dominio: 'licitamaisbrasil.com.br' }, municipais: { dominio: '' }, outros: { dominio: '' },
}
/** Endereços do ícone do portal, do mais confiável ao reserva. */
export function iconesPortal(id: string) {
  const i = ICONES[id] ?? ICONES.outros
  // Sem domínio (outros portais): mostra só as iniciais, sem ícone de nenhuma fonte.
  if (!i.dominio) return []
  return [
    `https://www.google.com/s2/favicons?domain=${i.dominio}&sz=64`,
    ...(i.direto ? [i.direto] : []),
    `https://icons.duckduckgo.com/ip3/${i.dominio.replace(/^www\./, '')}.ico`,
  ]
}

/** Portais acrescentados em 28/11/2026 (antes eram "outros"). */
export const PORTAIS_NOVOS = ['bbmnet', 'licitardigital', 'ammlicita', 'parana', 'ceara', 'fortaleza', 'paraiba', 'para', 'sergipe', 'licitamais', 'municipais']
/** Filtro guardado antes dos portais novos: quem marcava "outros" continua vendo esses editais. */
export function comPortaisNovos(portais: string[]) {
  return portais.includes('outros') && !PORTAIS_NOVOS.some((p) => portais.includes(p)) ? [...portais, ...PORTAIS_NOVOS] : portais
}

/** Página institucional da Caixa com acesso à consulta oficial de seus certames. */
export const URL_LICITACOES_CAIXA = 'https://www.caixa.gov.br/licitacoes/licitacoes-e-certames/Paginas/default.aspx'
