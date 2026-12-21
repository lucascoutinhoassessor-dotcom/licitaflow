"""Adaptador do relatório analítico e das tabelas regionais do SINAPI de 2026; não executa fórmulas."""
import argparse
import hashlib
import json
import re
import tempfile
from collections import Counter
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from zipfile import ZipFile, BadZipFile

from openpyxl import load_workbook
from importar_referencias import MAX_ARQUIVO, MAX_EXPANDIDO, UFS, sha, normalizar, converter_custo, exportar, validar_url

FORMULA_INTERNA = re.compile(r'=HYPERLINK\("#"&CELL\("address",OFFSET\(Analítico!\$B\$1,MATCH\(([1-9][0-9]{1,9}),Analítico!\$B:\$B,0\)-1,3\)\),\1\)')
REGIMES = {
    'sem_desoneracao': ('CSD', 'ISD', 'SEM DESONERAÇÃO'),
    'com_desoneracao': ('CCD', 'ICD', 'COM DESONERAÇÃO'),
}
SITUACOES = {'COM CUSTO', 'SEM CUSTO'}

def codigo_direto(valor):
    if isinstance(valor,int) and not isinstance(valor,bool) and 0<valor<10**10: return str(valor)
    if isinstance(valor,str) and re.fullmatch(r'[0-9]{1,10}',valor) and int(valor)>0: return str(int(valor))
    raise ValueError('Código ausente ou inválido')

def codigo_composicao(v):
    if isinstance(v,str) and (m:=FORMULA_INTERNA.fullmatch(v)): return m[1]
    return codigo_direto(v)

def texto(x):
    if not isinstance(x,str) or not x.strip() or x.startswith('='):
        raise ValueError('Texto de referência inválido')
    return x.strip()

def preco(x):
    # O arquivo oficial usa literais numéricos para valores, não execução/caches de fórmula.
    if x is not None and not ((isinstance(x,(int,float)) and not isinstance(x,bool)) or x in {'','-','—'}):
        raise ValueError('Preço SINAPI não literal: estrutura da fonte mudou')
    return converter_custo(x)

def linha_cabecalho(s, competencia, regime=None, tipo='analitico', nota_emissao=None):
    if not 11 <= (s.max_row or 0) <= 100_000 or not 8 <= (s.max_column or 0) <= 60:
        raise ValueError('Dimensão inesperada na planilha SINAPI')
    rows=list(s.iter_rows(min_row=1,max_row=10,values_only=True))
    ano,mes=competencia.split('-')
    if rows[2][:2] != ('Mês de Referência:',f'{mes}/{ano}'):
        raise ValueError('Competência SINAPI não corresponde à planilha')
    emissao=rows[3][1]
    if rows[3][0]!='Data de emissão:' or datetime.strptime(emissao,'%d/%m/%Y').date().isoformat()!=nota_emissao:
        raise ValueError('Data de emissão SINAPI não coincide')
    nome=rows[1][0]
    titulo={'analitico':'RELATÓRIO ANALÍTICO DE COMPOSIÇÕES','composicao':'RELATÓRIO DE CUSTOS DE COMPOSIÇÕES - ENCARGOS SOCIAIS ',
            'insumo':'RELATÓRIO DE PREÇOS DE INSUMOS - ENCARGOS SOCIAIS '}[tipo]
    if nome!=(titulo+(regime or '')):
        raise ValueError('Tipo/regime não confere com cabeçalho SINAPI')
    return rows

def coluna_uf(cab,uf,tipo):
    if tipo=='composicao':
        linhas=cab[8],cab[9]
        colunas=[i for i,v in enumerate(linhas[0]) if v==uf]
        if len(colunas)==1 and linhas[1][colunas[0]:colunas[0]+2]==('Custo (R$)','%AS'): return colunas[0]
    else:
        colunas=[i for i,v in enumerate(cab[9]) if v==uf and cab[3][i]==uf]
        if len(colunas)==1: return colunas[0]
    raise ValueError('Coluna de UF ou metadado de atribuição AS ambíguo')

def manifesto_analitico(s, meta):
    cab=linha_cabecalho(s,meta['competencia'],nota_emissao=meta['emissao'])
    if cab[9][:8]!=('Grupo','Código da\nComposição','Tipo Item','Código do\nItem','Descrição','Unidade','Coeficiente','Situação'):
        raise ValueError('O leiaute do analítico mudou')
    comp={}
    for n,row in enumerate(s.iter_rows(min_row=11,max_col=8,values_only=True),11):
        if all(x is None for x in row): continue
        g,c,t,item,d,u,q,sit=row
        if t is None and item is None and q is None:
            c=codigo_direto(c)
            if c in comp or sit not in SITUACOES: raise ValueError(f'Grupo principal duplicado ou com situação desconhecida ({n})')
            comp[c]={'descricao':texto(d),'grupo':texto(g),'unidade':texto(u),'situacao_oficial':sit,'linha_analitico':n}
    if not comp: raise ValueError('Sem composições analíticas')
    return comp

def ler_aba(s, p, regime, tipo, comp):
    cab=linha_cabecalho(s,p['competencia'],regime,tipo,p['emissao'])
    col=coluna_uf(cab,p['uf'],tipo)
    esperados=('Grupo','Código da\nComposição','Descrição','Unidade') if tipo=='composicao' else ('Classificação','Código do\nInsumo','Descrição do Insumo','Unidade','Origem de\nPreço')
    if cab[9][:len(esperados)]!=esperados:
        raise ValueError('O leiaute de dados mudou')
    vistos=set()
    linhas=[]
    for n,row in enumerate(s.iter_rows(min_row=11,max_col=col+(2 if tipo=='composicao' else 1),values_only=True),11):
        if all(x is None for x in row): continue
        g,c,d,u= row[:4]
        c=(codigo_composicao if tipo=='composicao' else codigo_direto)(c)
        if c in vistos: raise ValueError(f'Código duplicado na aba {s.title}: {c}')
        vistos.add(c)
        doc={'tipo':tipo,'codigo':c,'grupo':texto(g),'descricao':texto(d),'unidade':texto(u),'aba':s.title,'linha_oficial':n}
        valor,status=preco(row[col])
        if tipo=='composicao':
            ref=comp.get(c)
            if not ref or any(doc[k]!=ref[k] for k in ('grupo','descricao','unidade')):
                raise ValueError(f'Composição não reconciliada com Analítico: {c}')
            doc.update({k:ref[k] for k in ('situacao_oficial','linha_analitico')})
            if ref['situacao_oficial']!='COM CUSTO':
                if valor is not None: raise ValueError(f'Preço positivo contradiz situação analítica: {c}')
                valor,status=None,'sem_custo_analitico'
            elif valor is None:
                valor,status=None,'sem_custo_na_uf'
            atrib=row[col+1]
            if atrib is not None:
                if not isinstance(atrib,(int,float)) or isinstance(atrib,bool) or not 0<=atrib<=1:
                    raise ValueError(f'%AS inválido na linha {n}')
            doc['fracao_atribuida_sp']=str(Decimal(str(atrib))) if atrib is not None and valor is not None else None
        else:
            origem=row[4]
            if origem not in {'C','CR'}: raise ValueError(f'Origem de preço desconhecida da planilha: {origem}')
            doc['origem_preco']=origem
            if valor is None: status='sem_preco_na_uf'
        if p['situacao_nota']=='lote_sem_precos_confirmados':
            valor,status=None,'lote_sem_precos_confirmados'
        doc.update(custo_serie_decimal=valor,situacao=status)
        linhas.append(doc)
    if not linhas or (tipo=='composicao' and vistos != set(comp)):
        raise ValueError('Tabela incompleta frente ao manifesto analítico')
    return linhas

def validar(p,path):
    if not re.fullmatch(r'20\d{2}-(0[1-9]|1[0-2])',p['competencia']) or p['uf'] not in UFS:
        raise ValueError('UF/competência inválida')
    date.fromisoformat(p['emissao'])
    date.fromisoformat(p['notas_conferidas_em'])
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,44}',p['revisao']):
        raise ValueError('Revisão inválida')
    if p['situacao_nota'] not in {'confirmada_para_competencia','lote_sem_precos_confirmados','nota_atual_nao_confirmada'}:
        raise ValueError('Estado de nota inválido')
    if not validar_url('SINAPI',p['url']) or not validar_url('SINAPI',p['nota_url']):
        raise ValueError('URL de origem inválida')
    ano,m=p['competencia'].split('-')
    if not p['url'].endswith(f'/SINAPI-{ano}-{m}-formato-xlsx.zip'):
        raise ValueError('Competência do link oficial não confere')
    if p['membro'] != f'SINAPI_Referência_{ano}_{m}.xlsx':
        raise ValueError('Nome do membro não corresponde ao mês')
    if not (0<path.stat().st_size<=MAX_ARQUIVO) or sha(path)!=p['pacote_sha256']:
        raise ValueError('Checksum ou tamanho do pacote não conferem')

def importar_sinapi(path,p):
    validar(p,path)
    with tempfile.TemporaryDirectory() as d:
        membro=Path(d)/'referencia.xlsx'
        with ZipFile(path) as z:
            entradas=z.infolist()
            alvo=[i for i in entradas if i.filename==p['membro']]
            if len(entradas)>20 or sum(i.file_size for i in entradas)>MAX_EXPANDIDO or len(alvo)!=1 or not 0<alvo[0].file_size<=MAX_ARQUIVO:
                raise ValueError('Pacote incompleto, duplicado ou fora dos limites')
            dados=z.read(alvo[0])
            if hashlib.sha256(dados).hexdigest()!=p['sha256']:
                raise ValueError('O membro não corresponde ao hash do arquivo conferido')
            membro.write_bytes(dados)
        with ZipFile(membro) as z:
            if len(z.infolist())>5000 or sum(x.file_size for x in z.infolist())>MAX_EXPANDIDO or any('vbaproject' in x.filename.lower() for x in z.infolist()):
                raise ValueError('XLSX excede os limites admitidos')
        w=load_workbook(membro,read_only=True,data_only=False,keep_links=False)
        try:
            comp=manifesto_analitico(w['Analítico'],p)
            saida=[]
            for regime,(c,i,label) in REGIMES.items():
                linhas=ler_aba(w[c],p,label,'composicao',comp)+ler_aba(w[i],p,label,'insumo',comp)
                contagens={tipo:dict(Counter(x['situacao'] for x in linhas if x['tipo']==tipo)) for tipo in ('composicao','insumo')}
                meta={**p,'fonte':'SINAPI','regime':regime}
                estado = 'candidato_revisao_notas' if p['situacao_nota']=='nota_atual_nao_confirmada' else 'sem_precos_confirmados' if not any(x['custo_serie_decimal'] for x in linhas) else 'candidato_revisao'
                saida.append({'schema':2,'meta':meta,'estado':estado,'contagens':contagens,'itens':linhas})
        finally:
            w.close()
    return saida

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('pacote',type=Path)
    cli.add_argument('perfil',type=Path)
    cli.add_argument('pasta',type=Path)
    args=cli.parse_args()
    try:
        for doc in importar_sinapi(args.pacote,json.loads(args.perfil.read_text(encoding='utf-8'))):
            f=exportar(doc,args.pasta)
            print(json.dumps({'arquivo':str(f),'estado':doc['estado'],'contagens':doc['contagens']},ensure_ascii=False))
    except (ValueError,KeyError,TypeError,OSError,BadZipFile) as e:
        raise SystemExit(f'Importação SINAPI recusada: {e}')
