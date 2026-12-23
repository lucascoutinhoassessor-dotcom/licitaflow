// Demonstração ilustrativa: nada aqui consulta dados reais.
const RAMOS = [
  ['Limpeza', 'Serviço de limpeza de prédios públicos', 'R$ 480.000,00', 'R$ 452.000,00', 'R$ 37.666,67', 'Atestado de capacidade'],
  ['Informática', 'Compra de 120 notebooks e monitores', 'R$ 620.000,00', 'R$ 589.900,00', 'R$ 294.950,00', 'Ficha técnica do produto'],
  ['Escritório', 'Registro de preços de material de escritório', 'R$ 95.000,00', 'R$ 88.400,00', 'R$ 22.100,00', 'Catálogo dos itens'],
  ['Alimentos', 'Gêneros alimentícios para merenda escolar', 'R$ 310.000,00', 'R$ 296.500,00', 'R$ 24.708,33', 'Alvará sanitário'],
]
const ETAPAS = [
  ['Encontrar', 'Encontrado', r => ['A busca reúne publicações de vários portais.', [['Valor estimado', r[2]], ['Modalidade', 'Pregão eletrônico'], ['Propostas até', '12 dias', 'at'], ['Portal de origem', 'Identificado', 'ok']]]],
  ['Preparar', 'Conferido', r => ['Os documentos ficam prontos antes do prazo.', [['CND Federal', 'Em dia', 'ok'], ['FGTS', 'Vence em 6 dias', 'at'], [r[5], 'Anexado', 'ok'], ['Prazo para impugnação', 'Na agenda', 'ok']]]],
  ['Disputar', 'Em disputa', r => ['Itens, preço-limite e responsável no mesmo processo.', [['Valor da proposta', r[3]], ['Preço-limite', 'Definido', 'ok'], ['Responsável', 'Sua equipe'], ['Sessão', 'Amanhã, 9h', 'at']]]],
  ['Contratar', 'Homologado', r => ['A vitória vira contrato, com saldo e entregas.', [['Valor do contrato', r[3]], ['Empenho', 'Registrado', 'ok'], ['Próxima entrega', 'Em 15 dias'], ['Vigência', '12 meses']]]],
  ['Receber', 'Pago', r => ['Você sabe o que entrou e o que o órgão ainda deve.', [['Nota fiscal', r[4]], ['Pagamento', 'Recebido', 'ok'], ['Em atraso', 'Nada', 'ok'], ['Saldo do contrato', 'Atualizado', 'ok']]]],
]
const CLIENTES = [
  ['Cliente A', 'Limpeza', [['Processos ativos', '4'], ['Certidões', 'Todas em dia', 'ok'], ['Próximo prazo', 'Sessão em 3 dias'], ['A receber', 'R$ 37.666,67']]],
  ['Cliente B', 'Informática', [['Processos ativos', '2'], ['Certidões', 'CND vence em 6 dias', 'at'], ['Próximo prazo', 'Proposta em 8 dias'], ['A receber', 'R$ 294.950,00']]],
  ['Cliente C', 'Alimentos', [['Processos ativos', '7'], ['Certidões', 'Todas em dia', 'ok'], ['Próximo prazo', 'Recurso termina hoje', 've'], ['A receber', 'R$ 24.708,33']]],
]
const $ = id => document.getElementById(id)
const lista = itens => '<ul>' + itens.map(([a, b, c = '']) => `<li><span>${a}</span><span class="${c}">${b}</span></li>`).join('') + '</ul>'
let ramo = 0, etapa = 0, cliente = 0

function mostrarFolha() {
  const r = RAMOS[ramo], [, selo, dados] = ETAPAS[etapa], [frase, itens] = dados(r)
  const ultimo = etapa === ETAPAS.length - 1
  $('ramos').querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', i === ramo))
  $('passos').querySelectorAll('li').forEach((li, i) => {
    li.className = i <= etapa ? 'feito' : ''
    if (i === etapa) li.firstChild.setAttribute('aria-current', 'step')
    else li.firstChild.removeAttribute('aria-current')
  })
  $('folha').innerHTML = `<div class="orgao">Prefeitura de exemplo</div><span class="carimbo">${selo}</span>
    <h3>${r[1]}</h3><p class="etapa">${frase}</p>${lista(itens)}
    <div class="pe"><button class="avancar" id="avancar" type="button">${ultimo ? 'Ver de novo desde o edital' : 'Próxima etapa: ' + ETAPAS[etapa + 1][0].toLowerCase()}</button></div>`
  $('avancar').onclick = () => { etapa = ultimo ? 0 : etapa + 1; mostrarFolha(); $('avancar').focus({ preventScroll: true }) }
}
function mostrarCliente() {
  const [nome, vende, itens] = CLIENTES[cliente]
  $('clientes').querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', i === cliente))
  $('resumo').innerHTML = `<h3>${nome} · ${vende}</h3>${lista(itens)}`
}
$('ramos').innerHTML = RAMOS.map(r => `<button type="button">${r[0]}</button>`).join('')
$('passos').innerHTML = ETAPAS.map(e => `<li><button type="button">${e[0]}</button></li>`).join('')
$('clientes').innerHTML = CLIENTES.map(c => `<button type="button"><b>${c[0]}</b><small>${c[1]}</small></button>`).join('')
$('ramos').querySelectorAll('button').forEach((b, i) => { b.onclick = () => { ramo = i; etapa = 0; mostrarFolha() } })
$('passos').querySelectorAll('button').forEach((b, i) => { b.onclick = () => { etapa = i; mostrarFolha() } })
$('clientes').querySelectorAll('button').forEach((b, i) => { b.onclick = () => { cliente = i; mostrarCliente() } })
mostrarFolha()
mostrarCliente()
