// Preferências locais podem apenas restringir a política de envio que já foi confirmada.
// Não chama o WhatsApp, agenda, inclui participantes nem concede acesso.
const ESCOPO_CONTEUDO = ['radar','prazos','disputas','dicas']

/**
 * catálogo/autorização efetiva vêm de uma fonte do servidor. Uma preferência
 * ausente herda o plano; [] é uma escolha explícita de não receber categorias.
 * A ponte atual não consome estas preferências.
 */
export function resolverPreferenciasConteudoWhatsapp({ org, grupo, plano, politica, ajuste } = {}) {
  if(!politica||politica.confirmada!==true||![org,grupo,plano].every(x=>typeof x==='string'&&x.length>0)||
      politica.org!==org||politica.grupo!==grupo||politica.plano!==plano||
      !Array.isArray(politica.padraoPlano)||!Array.isArray(politica.autorizado))return {estado:'indisponivel',categorias:[]}
  if(ajuste!==undefined&&(!ajuste||ajuste.org!==org||ajuste.grupo!==grupo||ajuste.plano!==plano||
    !Array.isArray(ajuste.categorias)))return {estado:'indisponivel',categorias:[]}
  const desejadas=ajuste?.categorias??politica.padraoPlano
  return {estado:ajuste===undefined?'padrao_local':'personalizado_local',
    categorias:ESCOPO_CONTEUDO.filter(c=>desejadas.includes(c)&&politica.autorizado.includes(c))}
}
