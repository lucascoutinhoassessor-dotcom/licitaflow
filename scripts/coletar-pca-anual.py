"""Baixa e verifica lotes públicos PNCP por órgão/ano, com retomada local e limite de requisições."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path
import argparse
import csv as csvformat
import json
import re
import subprocess
from importlib import import_module

normalizar = import_module('importar-pca-csv-piloto')
BASE = 'https://pncp.gov.br/api/pncp/v1/orgaos'
MAX_KIB = 12 * 1024

def baixar(raiz, arq, sufixo):
    caminho = raiz / arq
    if not caminho.is_file():
        rascunho = caminho.with_suffix(caminho.suffix + '.tmp')
        try:
            subprocess.run(['curl','-fsS','--max-time','26','--max-filesize',f'{MAX_KIB}K',
                            '--proto','=https', '-o',str(rascunho), f'{BASE}/{sufixo}'], check=True, capture_output=True)
            rascunho.replace(caminho)
        finally:
            rascunho.unlink(missing_ok=True)
    return caminho

def coletar(raiz, cnpj, ano):
    escopo = f'{cnpj}/pca/{ano}'
    pasta = raiz / str(ano) / cnpj
    pasta.mkdir(parents=True,exist_ok=True)
    arquivos = []
    unidades = []
    for pagina in range(1, 7):
        arquivo = baixar(pasta, f'unidades-{pagina}.json', f'{escopo}/consolidado/unidades?pagina={pagina}&tamanhoPagina=50')
        linhas = json.loads(normalizar.ler_local(arquivo, 256*1024) or '[]')
        if not isinstance(linhas,list) or len(linhas)>50:
            raise ValueError('listagem oficial inesperada')
        arquivos.extend((arquivo.name, x) for x in linhas)
        if len(linhas)<50: break
    else:
        raise ValueError('não foi confirmado o fim da listagem de unidades')
    if not arquivos: return [], [], {'cnpj':cnpj,'ano':ano,'estado':'sem_planos_retornados'}
    seqs = set()
    for arquivo,x in arquivos:
        seq = x.get('sequencialPca')
        if (type(seq) is not int or not 1<=seq<=999_999_999_999 or seq in seqs or
            x.get('cnpj')!=cnpj or x.get('anoPca')!=ano):
            raise ValueError('unidade ou plano retornado não corresponde ao recorte')
        seqs.add(seq)
        unidades.append({'consolidado':f'plano-{seq}.json','listaUnidades':arquivo})
    csv = baixar(pasta, 'itens.csv', f'{escopo}/csv').name
    def metadado(u):
        seq = u['consolidado'][6:-5]
        try:
            baixar(pasta,u['consolidado'],f'{escopo}/{seq}/consolidado')
            return u
        except (subprocess.SubprocessError, OSError):
            return None
    with ThreadPoolExecutor(max_workers=2) as pool: confirmados = list(pool.map(metadado,unidades))
    por_unidade = {}
    with (pasta/csv).open(encoding='utf-8-sig', newline='') as stream:
        leitor=csvformat.DictReader(stream,delimiter=';',strict=True)
        for row in leitor:
            if None in row or any(v is None for v in row.values()): raise ValueError('CSV incompleto')
            por_unidade.setdefault(row['UASG'].strip(),[]).append(row)
    ps,its=[],[]
    cob={'cnpj':cnpj,'ano':ano,'semDescricao':0,'linhasLidas':0,'planosOficiais':len(unidades),'planosConciliados':0}
    for u in filter(None,confirmados):
        try:
            meta=json.loads(normalizar.ler_local(pasta/u['consolidado'],256*1024))
            rows=por_unidade.get(meta['codigoUnidade'],[])
            arquivo=u['consolidado'].replace('.json','.csv')
            with (pasta/arquivo).open('w',encoding='utf-8',newline='') as out:
                wr=csvformat.DictWriter(out,fieldnames=leitor.fieldnames,delimiter=';')
                wr.writeheader()
                wr.writerows(rows)
            planos,itens,parte=normalizar.converter_orgao({'cnpj':cnpj,'ano':ano,'csv':arquivo,'unidades':[u],
                'fonteCsvOficial':f'{BASE}/{escopo}/csv'},pasta,aceitar_nome_contratacao=True)
            if any(p['id'] in {v['id'] for v in ps} for p in planos): raise ValueError('plano repetido')
            ps+=planos;its+=itens;cob['planosConciliados']+=len(planos)
            for key in ('semDescricao','linhasLidas'): cob[key]+=parte[key]
        except (ValueError, KeyError, TypeError, OSError, csvformat.Error):
            continue
    completo = cob['planosConciliados']==len(unidades) and cob['linhasLidas']==sum(map(len,por_unidade.values()))
    return ps,its,{**cob,'estado':'conciliado' if completo else 'parcial' if its else 'mantido'}

def main():
    cmd = argparse.ArgumentParser()
    cmd.add_argument('--cache',type=Path,required=True)
    cmd.add_argument('--saida',type=Path,required=True)
    cmd.add_argument('--ano',type=int,required=True)
    cmd.add_argument('cnpjs',nargs='+')
    args = cmd.parse_args()
    if not 2022<=args.ano<=2099 or not 1<=len(args.cnpjs)<=5 or any(not re.fullmatch(r'\d{14}',c) for c in args.cnpjs):
        cmd.error('forneça um ano e até cinco CNPJs públicos')
    args.saida.mkdir(exist_ok=True,parents=True)
    caminho=args.saida/f'ano-{args.ano}.json'
    raw = json.loads(caminho.read_text()) if caminho.exists() else {'versao':1,'fonte':'PNCP/PCA','escopo':'parcial','planos':[],'itens':[]}
    planos={p['id']:p for p in raw['planos']}
    itens={i['id']:i for i in raw['itens']}
    for c in dict.fromkeys(args.cnpjs):
        try:
            ps,its,info=coletar(args.cache,c,args.ano)
            if not its: print(json.dumps(info),flush=True); continue
            if any(p['id'] in planos and any(planos[p['id']].get(k)!=p[k] for k in ('uf','esfera','orgao')) for p in ps):
                raise ValueError('metadados divergem de plano já verificado')
            proximos={**planos,**{p['id']:p for p in ps}}
            # A carga cumulativa não rebaixa nem remove registros já verificados.
            novos={**{i['id']:i for i in its},**itens}
            d=datetime.now(ZoneInfo('America/Sao_Paulo')).date().isoformat()
            payload=json.dumps({**raw,'dataColeta':d,'planos':list(proximos.values()),'itens':list(novos.values())},ensure_ascii=False,separators=(',',':')).encode()
            if len(novos)>25000 or len(payload)>12*1024**2: raise ValueError('limite do arquivo anual atingido; migrar a carga a armazenamento paginado')
            if len(novos)>len(itens):
                tmp=caminho.with_suffix('.tmp'); tmp.write_bytes(payload); tmp.replace(caminho)
                planos,itens=proximos,novos
            print(json.dumps(info|{'itensNoArquivo':len(itens)}),flush=True)
        except (ValueError, KeyError, TypeError, subprocess.SubprocessError, OSError, csvformat.Error) as e:
            print(json.dumps({'cnpj':c,'ano':args.ano,'estado':'mantido','erro':str(e)[:200]}),flush=True)

if __name__=='__main__': main()
