"""PCA CSV oficial por CNPJ/ano; normalização offline para a amostra privada."""
import csv
import io
import json
import re
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

LIMITE_ARQUIVO = 12 * 1024 * 1024
LIMITE_ITENS = 25_000
CAMPOS = (
    'UASG', 'Id do item no PCA', 'Categoria do Item', 'Nome da Futura Contratação',
    'Código da Classificação Superior (Classe/Grupo)', 'Nome da Classificação Superior (Classe/Grupo)', 'Nome do PDM do Item', 'Código do Item',
    'Descrição do Item', 'Unidade de Fornecimento', 'Quantidade Estimada',
    'Valor Total Estimado (R$)', 'Data Desejada',
)
UFS = set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split())
UASG = re.compile(r'[A-Za-z0-9][A-Za-z0-9._/-]{0,79}')
RE_CONTROLE = re.compile(r'(\d{14})-0-(\d{1,12})/(20[2-9]\d)')
RE_POSITIVO = re.compile(r'(?:\d{1,16}|\d{1,3}(?:\.\d{3}){1,5})(?:,\d{1,8})?')
RE_ITEM = re.compile(r'[1-9]\d{0,11}')

def ler_local(caminho, limite=LIMITE_ARQUIVO):
    with Path(caminho).open('rb') as arq:
        bruto = arq.read(limite + 1)
    if len(bruto) > limite:
        raise ValueError('arquivo acima do limite do piloto')
    return bruto.decode('utf-8-sig')

def valor_positivo(texto):
    texto = texto.strip()
    if not texto:
        return None
    if not RE_POSITIVO.fullmatch(texto):
        raise ValueError('número fora do formato padrão do CSV PNCP')
    valor = Decimal(texto.replace('.', '').replace(',', '.'))
    return float(valor) if valor > 0 else None

def data_item(texto):
    texto = texto.strip()
    if not texto:
        return None
    if not re.fullmatch(r'\d{2}/\d{2}/20\d{2}', texto):
        raise ValueError('data desejada fora do formato oficial')
    d, m, a = map(int, texto.split('/'))
    return date(a, m, d).isoformat()

def converter_orgao(pacote, raiz, aceitar_nome_contratacao=False):
    cnpj = pacote['cnpj']
    ano = pacote['ano']
    nome_csv = pacote.get('arquivoCsvOriginal', '')
    origem = pacote.get('fonteCsvOficial')
    if not re.fullmatch(r'\d{14}', cnpj) or not isinstance(ano, int) or not 2020 <= ano <= 2099:
        raise ValueError('identidade inválida no manifesto')
    if origem is not None:
        if origem != f'https://pncp.gov.br/api/pncp/v1/orgaos/{cnpj}/pca/{ano}/csv':
            raise ValueError('a URL oficial da exportação não corresponde ao órgão e ano')
    elif not nome_csv.startswith(f'{cnpj} - ') or not nome_csv.endswith(f' - {ano}.csv'):
        raise ValueError('nome da exportação não vincula CNPJ/ano selecionados')
    unidades = {}
    for u in pacote['unidades']:
        p = json.loads(ler_local(raiz/u['consolidado'], 256*1024))
        l = json.loads(ler_local(raiz/u['listaUnidades'], 256*1024))
        m = RE_CONTROLE.fullmatch(p.get('numeroControlePNCP', ''))
        cod = p.get('codigoUnidade','')
        seq = p.get('sequencialPca')
        if (not m or m[1] != cnpj or int(m[3]) != ano or not isinstance(seq,int) or seq <= 0 or int(m[2]) != seq or
            p.get('cnpj') != cnpj or p.get('anoPca') != ano or not UASG.fullmatch(cod) or cod in unidades or
            not isinstance(p.get('uf'),str) or p['uf'] not in UFS or
            not isinstance(p.get('razaoSocial'),str) or not p['razaoSocial'].strip() or
            not isinstance(p.get('quantidade'),int) or not 0 <= p['quantidade'] <= LIMITE_ITENS):
            raise ValueError('metadados oficiais do plano inválidos ou ambíguos')
        confirmacao = [r for r in l if r.get('numeroControlePNCP') == m[0] and r.get('codigoUnidade') == cod and r.get('quantidade') == p['quantidade']]
        if len(confirmacao) != 1:
            raise ValueError('lista de unidades não confirma identidade e quantidade declarada')
        esfera = confirmacao[0].get('esfera')
        unidades[cod] = {**p,'id':f'{cnpj}/{ano}/{seq}','orgao':p['razaoSocial'],'esfera':esfera if esfera in ('F','M','E','D') else None}
    if not unidades or len({p['id'] for p in unidades.values()}) != len(unidades):
        raise ValueError('informe cada unidade verificada uma única vez')
    planos = [{k:p[k] for k in ('id','orgao','uf','esfera','codigoUnidade')} for p in unidades.values()]
    corpo = ler_local(raiz/pacote['csv'])
    leitor = csv.DictReader(io.StringIO(corpo,newline=''), delimiter=';', strict=True)
    if leitor.fieldnames is None or len(leitor.fieldnames) != len(set(leitor.fieldnames)) or not set(CAMPOS) <= set(leitor.fieldnames):
        raise ValueError('colunas da exportação inesperadas')
    ids, itens, contagem = set(), [], {k:0 for k in unidades}
    sem_descricao = 0
    for row in leitor:
        if len(ids) >= LIMITE_ITENS or None in row or any(v is None for v in row.values()):
            raise ValueError('página truncada, acima do limite ou registro mal formado')
        cod = row['UASG'].strip()
        u = unidades.get(cod)
        num = row['Id do item no PCA'].strip()
        desc = row['Descrição do Item'].strip() or row['Nome do PDM do Item'].strip()
        descricao_do_grupo = not desc and aceitar_nome_contratacao
        if descricao_do_grupo:
            desc = row['Nome da Futura Contratação'].strip()
        if not u or not RE_ITEM.fullmatch(num) or len(desc) > 2048:
            raise ValueError('unidade desconhecida, item inválido ou descrição fora do limite')
        id_ = f"{u['id']}/{num}"
        if id_ in ids:
            raise ValueError('item duplicado no plano oficial')
        ids.add(id_)
        contagem[cod] += 1
        if not desc:
            sem_descricao += 1
            continue
        itens.append({'id':id_,'orgao':u['orgao'],'uf':u['uf'],'esfera':u['esfera'],'unidade':u.get('nomeUnidade'),
            'descricao':desc,**({'descricaoDoGrupo':True} if descricao_do_grupo else {}),'codigoItem':row['Código do Item'],'categoria':row['Categoria do Item'],
            'codigoClasse':row['Código da Classificação Superior (Classe/Grupo)'],'classificacao':row['Nome da Classificação Superior (Classe/Grupo)'],'grupo':row['Nome da Futura Contratação'],
            'pdmDescricao':row['Nome do PDM do Item'],'medida':row['Unidade de Fornecimento'],
            'dataDesejada':data_item(row['Data Desejada']),'quantidade':valor_positivo(row['Quantidade Estimada']),
            'valorEstimado':valor_positivo(row['Valor Total Estimado (R$)'])})
    if any(contagem[k] != p['quantidade'] for k,p in unidades.items()):
        raise ValueError('CSV não reconcilia com quantidade de itens dos planos declarados')
    return planos, itens, {'cnpj':cnpj,'ano':ano,'linhasLidas':len(ids),'semDescricao':sem_descricao}

def converter(manifesto, raiz):
    dia = date.fromisoformat(manifesto['dataColeta'])
    if not re.fullmatch(r'20\d{2}-\d{2}-\d{2}',dia.isoformat()):
        raise ValueError('data da coleta inválida')
    pacotes = manifesto['orgaos']
    if not isinstance(pacotes,list) or not 1 <= len(pacotes) <= 10:
        raise ValueError('piloto aceita de um a dez órgãos identificados')
    planos, itens, cobertura = [], [], []
    for pacote in pacotes:
        ps, its, cob = converter_orgao(pacote,raiz)
        planos += ps; itens += its; cobertura.append(cob)
        if sum(c['linhasLidas'] for c in cobertura) > LIMITE_ITENS:
            raise ValueError('limite total de itens da amostra ultrapassado')
    if len({p['id'] for p in planos}) != len(planos):
        raise ValueError('planos repetidos entre arquivos')
    return {'versao':1,'fonte':'PNCP/PCA','escopo':'parcial','dataColeta':dia.isoformat(),'planos':planos,'itens':itens,'coberturaCsv':cobertura}

if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('Uso: importar-pca-csv-piloto.py MANIFESTO.json SAIDA.json')
    man = Path(sys.argv[1]).resolve()
    saida = converter(json.loads(ler_local(man,256*1024)),man.parent)
    corpo = json.dumps(saida,ensure_ascii=False,separators=(',', ':')).encode()
    if len(corpo) > LIMITE_ARQUIVO:
        raise ValueError('saída acima do limite do índice local')
    with Path(sys.argv[2]).open('xb') as arq:
        arq.write(corpo)
    print(f"{len(saida['planos'])} planos, {len(saida['itens'])} itens, cobertura parcial")
