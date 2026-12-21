#!/usr/bin/env python3
"""Consulta e compara snapshots locais de referências; não acessa rede nem orçamentos."""
import argparse
import hashlib
import json
from decimal import Decimal, InvalidOperation
from pathlib import Path

from importar_referencias import MAX_LINHAS, REGIMES, UFS, normalizar, validar_url

MAX_SNAPSHOT = 64 * 1024 * 1024
ESTADOS_LOTE = {'fixture','candidato_revisao','candidato_revisao_notas','aguarda_identificar_regime','sem_precos_confirmados'}
TIPOS = {'composicao','insumo'}


def carregar(caminho):
    """Lê o envelope produzido pelos importadores; lote = fonte/UF/mês/regime/revisão."""
    with Path(caminho).open('rb') as arquivo:
        bruto = arquivo.read(MAX_SNAPSHOT + 1)
    if not bruto or len(bruto) > MAX_SNAPSHOT:
        raise ValueError('Snapshot vazio ou acima do limite')
    return validar(json.loads(bruto), hashlib.sha256(bruto).hexdigest())


def validar(doc, digest):
    if doc['schema'] not in {1,2} or doc['estado'] not in ESTADOS_LOTE:
        raise ValueError('Versão ou estado do snapshot não reconhecido')
    m = doc['meta']
    if m['fonte'] not in {'SINAPI','SICRO'} or m['uf'] not in UFS or m['regime'] not in REGIMES or not validar_url(m['fonte'],m['url']):
        raise ValueError('Origem, UF ou regime inválido')
    itens = doc['itens']
    if not isinstance(itens,list) or not 0 < len(itens) <= MAX_LINHAS:
        raise ValueError('Quantidade inválida de itens')
    catalogo = {}
    for x in itens:
        tipo = x.get('tipo','composicao')
        codigo, descricao, unidade = x['codigo'], x['descricao'], x['unidade']
        if tipo not in TIPOS or not all(isinstance(s,str) and s.strip() for s in (codigo,descricao,unidade)):
            raise ValueError('Código ou classificação de item inválidos')
        valor = x['custo_serie_decimal']
        if valor is not None:
            if not isinstance(valor,str):
                raise ValueError('O custo deve ser um decimal indicado pela fonte')
            valor = Decimal(valor)
            if not valor.is_finite() or valor <= 0 or valor > Decimal('1000000000'):
                raise ValueError('Custo fora dos limites')
        chave = (tipo,codigo)
        if chave in catalogo:
            raise ValueError('Código duplicado no mesmo tipo de referência')
        catalogo[chave] = {**x,'tipo':tipo}
    meta = {k:m[k] for k in ('fonte','uf','competencia','regime','revisao','url')}
    return {'meta':meta,'sha256_snapshot':digest,'estado':doc['estado'],'itens':catalogo}


def buscar(s, *, texto='', codigo='', tipo='', categoria='', unidade='', pagina=1, tamanho=25):
    if not 1 <= pagina <= MAX_LINHAS or not 1 <= tamanho <= 100 or tipo not in TIPOS | {''}:
        raise ValueError('Filtro ou paginação inválida')
    if any(not isinstance(x,str) or len(x)>200 for x in (texto,codigo,categoria,unidade)):
        raise ValueError('Filtro inválido')
    termos = normalizar(texto).split()
    cat = normalizar(categoria)
    un = normalizar(unidade)
    linhas = [
        x for (t,c),x in s['itens'].items()
        if (not tipo or t==tipo) and (not codigo or normalizar(c)==normalizar(codigo))
        and (not cat or cat in normalizar(x.get('grupo',''))) and (not un or un==normalizar(x['unidade']))
        and (not termos or all(p in normalizar(x['descricao']) for p in termos))
    ]
    linhas.sort(key=lambda x:(x['tipo'],x['codigo']))
    inicio = (pagina-1)*tamanho
    return {**identidade(s),'total':len(linhas),'pagina':pagina,'tamanho':tamanho,'itens':linhas[inicio:inicio+tamanho]}


def identidade(s):
    return {**s['meta'],'estado_lote':s['estado'],'sha256_snapshot':s['sha256_snapshot']}


def comparar(a,b):
    if any(a['meta'][k] != b['meta'][k] for k in ('fonte','uf','regime')):
        raise ValueError('Compare apenas a mesma fonte, UF e regime')
    if a['estado'] == 'fixture' or b['estado'] == 'fixture':
        if a['estado'] != b['estado']:
            raise ValueError('Não misture um lote de teste com um lote real')
    a_itens,b_itens = a['itens'],b['itens']
    novos,ausentes,alterados = [],[],[]
    for k in sorted(a_itens.keys() | b_itens.keys()):
        anterior,atual = a_itens.get(k),b_itens.get(k)
        ident = {'tipo':k[0],'codigo':k[1]}
        if anterior is None:
            novos.append(ident)
        elif atual is None:
            ausentes.append(ident)
        else:
            p,q = [x['custo_serie_decimal'] for x in (anterior,atual)]
            pp,qq = [Decimal(v) if v is not None else None for v in (p,q)]
            dif = {c:{'de':anterior.get(c),'para':atual.get(c)} for c in ('situacao','descricao','unidade','grupo') if anterior.get(c)!=atual.get(c)}
            if pp != qq:
                dif['preco'] = {'de':p,'para':q,'diferenca':str(qq-pp) if pp is not None and qq is not None else None}
            if dif:
                alterados.append({**ident,'mudancas':dif})
    return {'anterior':identidade(a),'posterior':identidade(b),'novos':novos,'ausentes_na_nova_edicao':ausentes,'alterados':alterados}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='acao',required=True)
    c = sub.add_parser('buscar',help='busca em uma competência local')
    c.add_argument('snapshot',type=Path)
    c.add_argument('--texto',default=''); c.add_argument('--codigo',default='')
    c.add_argument('--tipo',choices=sorted(TIPOS),default='')
    c.add_argument('--categoria',default=''); c.add_argument('--unidade',default='')
    c.add_argument('--pagina',type=int,default=1); c.add_argument('--tamanho',type=int,default=25)
    d = sub.add_parser('comparar',help='mostra diferenças, sem modificar os snapshots')
    d.add_argument('anterior',type=Path); d.add_argument('posterior',type=Path)
    args = vars(p.parse_args())
    acao = args.pop('acao')
    try:
        saida = buscar(carregar(args.pop('snapshot')), **args) if acao == 'buscar' else comparar(carregar(args['anterior']),carregar(args['posterior']))
        print(json.dumps(saida,ensure_ascii=False))
    except (ValueError,TypeError,KeyError,OSError,InvalidOperation) as erro:
        p.exit(2,f'Operação recusada: {erro}\n')


if __name__ == '__main__':
    main()
