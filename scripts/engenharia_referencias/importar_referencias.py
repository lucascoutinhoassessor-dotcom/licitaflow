#!/usr/bin/env python3
"""Piloto local; não baixa arquivos, não publica e não acessa banco."""
import argparse
import hashlib
import json
import os
import tempfile
import re
import subprocess
import sys
import unicodedata
from collections import Counter
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook
from openpyxl.utils.cell import coordinate_from_string, column_index_from_string

MAX_ARQUIVO = 50 * 1024 * 1024
MAX_EXPANDIDO = 220 * 1024 * 1024
MAX_LINHAS = 100_000
UFS = set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split())
REGIMES = {"com_desoneracao", "sem_desoneracao", "nao_identificado"}

def sha(path):
    with path.open('rb') as arquivo:
        return hashlib.file_digest(arquivo, 'sha256').hexdigest()

def normalizar(valor):
    return ' '.join(''.join(c for c in unicodedata.normalize('NFD', str('' if valor is None else valor))
                            if unicodedata.category(c) != 'Mn').upper().split())

def validar_url(fonte, url):
    partes = urlsplit(url)
    dominios = {'SINAPI': {'caixa.gov.br','www.caixa.gov.br'}, 'SICRO': {'gov.br','www.gov.br'}}
    return (partes.scheme == 'https' and partes.hostname in dominios[fonte] and not partes.username and
            not partes.password and partes.port in (None,443) and
            (fonte != 'SICRO' or partes.path.startswith('/dnit/')))

def validar_perfil(p, path, pacote):
    if p['fonte'] not in {'SINAPI','SICRO'} or p['uf'] not in UFS or p['regime'] not in REGIMES:
        raise ValueError('Fonte, estado ou regime não reconhecidos')
    if p['fonte']=='SINAPI' and p['regime']=='nao_identificado':
        raise ValueError('Regime do SINAPI precisa estar identificado')
    if not p['fixture']:
        if not pacote or not (0 < pacote.stat().st_size <= MAX_ARQUIVO) or not re.fullmatch(r'[0-9a-f]{64}',p['pacote_sha256']) or sha(pacote)!=p['pacote_sha256']:
            raise ValueError('O pacote da publicação oficial precisa corresponder ao SHA-256')
        if not Path(p['membro']).name.lower().endswith('.xlsx') or not p['membro']:
            raise ValueError('Identifique o membro XLSX extraído')
        if p['fonte']=='SICRO':
            with tempfile.TemporaryDirectory() as d:
                extraido=Path(d)/'extraido.xlsx'
                extrator=Path(__file__).with_name('extrair_amostra.py')
                try: subprocess.run([sys.executable,str(extrator),str(pacote),'--membro',p['membro'],'--destino',str(extraido)],
                                    check=True,timeout=40,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                except (subprocess.SubprocessError,OSError) as erro:
                    raise ValueError('Falha ao confirmar membro XLSX dentro do pacote SICRO') from erro
                if sha(extraido)!=p['sha256']:
                    raise ValueError('O XLSX não corresponde ao membro do pacote SICRO')
        else:
            with ZipFile(pacote) as z:
                membros=[x for x in z.infolist() if x.filename==p['membro']]
                if len(membros)!=1 or not 0<membros[0].file_size<=MAX_ARQUIVO or membros[0].flag_bits&1:
                    raise ValueError('O membro oficial SINAPI está ausente, duplicado ou excedeu o limite')
                with z.open(membros[0]) as f:
                    if hashlib.file_digest(f,'sha256').hexdigest()!=p['sha256']:
                        raise ValueError('O XLSX não corresponde ao membro do pacote SINAPI')
    if not re.fullmatch(r'20\d{2}-(0[1-9]|1[0-2])',p['competencia']):
        raise ValueError('Competência inválida')
    if not re.fullmatch(r'[A-Za-z0-9_.-]{1,45}',p['revisao']) or p['revisao'].startswith('.'):
        raise ValueError('Revisão inválida')
    if not validar_url(p['fonte'],p['url']) or not validar_url(p['fonte'],p['nota_url']):
        raise ValueError('A referência e a nota exigem fonte oficial')
    if type(p['fixture']) is not bool or not re.fullmatch(r'[0-9a-f]{64}',p['sha256']):
        raise ValueError('Informe origem fixture/real e SHA-256 do XLSX')
    if not p['fixture'] and (p['revisao'] == 'fixture' or p['autorizacao_precos'] not in ('permitidos','indisponiveis')):
        raise ValueError('A planilha real exige revisão identificada e inspeção das notas da fonte')
    if type(p['autorizacao_precos']) is not str or p['autorizacao_precos'] not in ('permitidos','indisponiveis'):
        raise ValueError('Autorização de preços da fonte precisa estar explícita')
    date.fromisoformat(p['notas_conferidas_em'])
    if not isinstance(p['provas'], dict) or not p['provas']:
        raise ValueError('Declarações da origem precisam ser conferidas em células âncora')
    if not (1 <= p['cabecalho'] <= 1000 and p['cabecalho'] < p['inicio'] <= 1001):
        raise ValueError('Linha de cabeçalho/início fora da janela aceita')
    if not {'codigo','descricao','unidade','custo'} <= p['colunas'].keys() or not p['colunas'].keys() <= {'codigo','descricao','unidade','custo','situacao'}:
        raise ValueError('Mapeamento de coluna inválido')
    if p['fonte']=='SINAPI' and 'situacao' not in p['colunas']:
        raise ValueError('SINAPI precisa do campo de situação, não apenas valor numérico')
    for m in p['colunas'].values():
        if not re.fullmatch(r'[A-Z]{1,2}',m['coluna']) or not m['titulo']:
            raise ValueError('Coluna ou cabeçalho inválido')
    if len({m['coluna'] for m in p['colunas'].values()}) != len(p['colunas']):
        raise ValueError('Colunas de dados precisam ser distintas')
    if path.suffix.lower() != '.xlsx' or not (0 < path.stat().st_size <= MAX_ARQUIVO) or sha(path)!=p['sha256']:
        raise ValueError('Arquivo não corresponde ao formato, limite ou checksum esperado')
    with ZipFile(path) as z:
        entradas=z.infolist()
        if len(entradas)>5000 or sum(i.file_size for i in entradas)>MAX_EXPANDIDO or any(
            i.flag_bits & 1 or i.file_size>MAX_EXPANDIDO or 'vbaproject' in i.filename.lower() for i in entradas):
            raise ValueError('Pacote comprimido fora dos limites do piloto')

def converter_custo(value):
    if value is None or normalizar(value) in {'','-','—','S/D','ND','N/D','N.A.','SEM CUSTO','NAO DISPONIVEL'}:
        return None,'indisponivel'
    if isinstance(value,bool):
        raise ValueError('Custo booleano inválido')
    v = str(value).strip()
    if isinstance(value,str) and ',' in v:
        if not re.fullmatch(r'(\d+|\d{1,3}(\.\d{3})+),\d{1,6}',v):
            raise ValueError(f'Custo ambíguo: {v[:30]}')
        v=v.replace('.','').replace(',','.')
    elif isinstance(value, str) and not re.fullmatch(r'\d+(\.\d{1,6})?',v):
        raise ValueError(f'Custo textual não reconhecido: {v[:30]}')
    try: d=Decimal(v)
    except InvalidOperation as erro: raise ValueError('Custo não numérico') from erro
    if not d.is_finite() or d<0 or d>Decimal(1_000_000_000):
        raise ValueError('Custo fora da faixa aceita')
    if not d:
        return None,'zero_na_fonte_nao_validado'
    return format(d,'f'),'disponivel'

def importar(path,p,pacote=None):
    validar_perfil(p,path,pacote)
    wb=load_workbook(path,read_only=True,data_only=True,keep_links=False)
    try:
        folha=wb[p['aba']]
        if folha.max_row is None or folha.max_row > MAX_LINHAS+1000 or folha.max_column is None or folha.max_column > 1000:
            raise ValueError('Dimensão da aba inválida')
        colunas = {k:column_index_from_string(m['coluna']) for k,m in p['colunas'].items()}
        max_col=max(colunas.values())
        max_prova=0
        provas={}
        for coord,valor in p['provas'].items():
            letras,num=coordinate_from_string(coord)
            coluna=column_index_from_string(letras)
            if num>p['cabecalho'] or coluna>100:
                raise ValueError('Célula âncora fora do cabeçalho')
            provas.setdefault(num,[]).append((coluna,valor))
            max_prova=max(coluna,max_prova)
        resultados={}
        estatisticas=Counter()
        for numero,linha in enumerate(folha.iter_rows(min_row=1,max_col=max(max_col,max_prova),values_only=True),start=1):
            for coluna,valor in provas.get(numero,[]):
                if normalizar(linha[coluna-1]) != normalizar(valor):
                    raise ValueError('Metadados declarados não conferem com a planilha')
            if numero==p['cabecalho']:
                for campo,m in p['colunas'].items():
                    if normalizar(linha[colunas[campo]-1]) != normalizar(m['titulo']):
                        raise ValueError(f'Cabeçalho alterado: {campo}')
            if numero<p['inicio']: continue
            r={k:linha[v-1] for k,v in colunas.items()}
            if all(v is None or not str(v).strip() for v in r.values()): continue
            codigo=r['codigo']
            if isinstance(codigo,int) and not isinstance(codigo,bool): codigo=str(codigo)
            if not isinstance(codigo,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}',codigo.strip()) or not isinstance(r['descricao'],str) or not isinstance(r['unidade'],str) or not r['descricao'].strip() or not r['unidade'].strip():
                raise ValueError(f'Linha inválida na planilha: {numero}')
            codigo=codigo.strip()
            if codigo in resultados:
                raise ValueError(f'Código duplicado ou revisão mesclada: {codigo}')
            custo,situacao=converter_custo(r['custo'])
            status=normalizar(r.get('situacao'))
            if 'situacao' in colunas:
                if status not in {'COM CUSTO','SEM CUSTO','NAO DISPONIVEL'}:
                    raise ValueError(f'Situação não reconhecida na linha {numero}')
                if status!='COM CUSTO':
                    custo,situacao=None,'indisponivel'
            if p['autorizacao_precos']=='indisponiveis':
                custo,situacao=None,'lote_sem_precos_confirmados'
            resultados[codigo]={'codigo':codigo,'descricao':r['descricao'].strip(),'unidade':r['unidade'].strip(),
                                'custo_serie_decimal':custo,'situacao':situacao,'linha_oficial':numero}
            estatisticas[situacao] += 1
        if not resultados or len(resultados)>MAX_LINHAS:
            raise ValueError('Nenhum item íntegro ou tamanho excessivo')
    finally:
        wb.close()
    meta={k:p[k] for k in ('fonte','uf','competencia','regime','revisao','url','sha256','nota_url','notas_conferidas_em','autorizacao_precos','fixture')}
    if not p['fixture']:
        meta.update({k:p[k] for k in ('pacote_sha256','membro')})
    estado=('fixture' if p['fixture'] else 'sem_precos_confirmados' if not estatisticas['disponivel'] else
            'aguarda_identificar_regime' if p['regime']=='nao_identificado' else 'candidato_revisao')
    return {'schema':1,'meta':meta,'estado':estado,'contagens':dict(estatisticas),'itens':list(resultados.values())}

def exportar(doc,pasta):
    m=doc['meta']
    name = '_'.join([m['fonte'],m['uf'],m['competencia'],m['regime'],m['revisao'],m['sha256'][:16]])+'.json'
    output=pasta/name
    dados=json.dumps(doc,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n'
    pasta.mkdir(exist_ok=True,parents=True)
    candidato=None
    try:
        with tempfile.NamedTemporaryFile('w',dir=pasta,encoding='utf-8',delete=False) as f:
            candidato=Path(f.name)
            f.write(dados)
            f.flush()
            os.fsync(f.fileno())
        try: os.link(candidato,output)
        except FileExistsError:
            if output.read_text(encoding='utf-8') != dados:
                raise ValueError('A revisão já existe com metadados diferentes; não substituída')
    finally:
        if candidato is not None: candidato.unlink(missing_ok=True)
    return output

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('planilha',type=Path)
    parser.add_argument('perfil',type=Path)
    parser.add_argument('pasta',type=Path)
    parser.add_argument('--pacote',type=Path)
    args=parser.parse_args()
    try:
        doc=importar(args.planilha,json.loads(args.perfil.read_text(encoding='utf-8')),args.pacote)
        output=exportar(doc,args.pasta)
        print(json.dumps({'arquivo':str(output),'estado':doc['estado'],'contagens':doc['contagens']},ensure_ascii=False))
    except (ValueError,KeyError,TypeError,OSError,BadZipFile) as e:
        raise SystemExit(f'Importação recusada: {e}')

if __name__=='__main__': main()
