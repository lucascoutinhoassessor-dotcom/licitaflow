"""Small, isolated candidate build from the official SEGES archive; does not write to a database."""
import argparse, json, os, re, tempfile
from datetime import date, timedelta
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, HTTPRedirectHandler, build_opener
from reconcile_csv import reconcile

ORIGEM='https://repositorio.dados.gov.br/seges/comprasgov/pncp'
TIPOS=('item_resultado','compra')
MAX_BYTES=24*1024*1024

class SemPartes(ValueError):
    """A fonte respondeu, mas não há resultado verificado no recorte."""

class SemRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None

def particao(m):
    if not isinstance(m,str) or not re.fullmatch(r'20[2-9]\d-(0[1-9]|1[0-2])',m): raise ValueError('Mês inválido')
    return tuple(m.split('-'))

def url(m,tipo):
    a,n=particao(m)
    if tipo not in TIPOS: raise ValueError('Tipo de arquivo inválido')
    return f'{ORIGEM}/{a}/{n}/{tipo}_{a}_{n}.csv.zip'

def baixar(cache,m,tipo,abrir=None):
    prefix=url(m,tipo)
    cache=Path(cache);cache.mkdir(mode=0o700,parents=True,exist_ok=True)
    if cache.is_symlink() or cache.stat().st_mode & 0o077:
        raise ValueError("Use um diretório privado e dedicado para o cache")
    alvo=cache/f'{m}-{tipo}.zip'
    meta=cache/f'{m}-{tipo}.json'
    velho={}
    if meta.exists() and alvo.exists():
        try:
            d=json.loads(meta.read_text())
            if d.get('origem')==prefix and 0 < alvo.stat().st_size <= MAX_BYTES:velho=d
        except(OSError,ValueError): pass
    headers={'Accept':'application/zip','User-Agent':'LicitaForce exportacao publica/1'}
    if velho.get('etag'):headers['If-None-Match']=velho['etag']
    if velho.get('modified'):headers['If-Modified-Since']=velho['modified']
    req=Request(prefix,headers=headers)
    try:
        with (abrir or build_opener(SemRedirect).open)(req,timeout=14) as res:
            if res.status!=200 or res.geturl()!=prefix or int(res.headers.get('Content-Length','0'))>MAX_BYTES:
                raise ValueError('Arquivo oficial indisponível ou acima do limite')
            # Some origins may return a new copy without a size header.
            with tempfile.NamedTemporaryFile(dir=cache,delete=False) as fo:
                prox=Path(fo.name)
                try:
                    total=0
                    for chunk in iter(lambda:res.read(65536),b''):
                        total+=len(chunk)
                        if total>MAX_BYTES:raise ValueError('Arquivo oficial acima do limite')
                        fo.write(chunk)
                    if total==0:raise ValueError('Arquivo oficial vazio')
                    nova={'origem':prefix,'etag':res.headers.get('ETag'),'modified':res.headers.get('Last-Modified')}
                    os.replace(prox,alvo)
                finally:
                    prox.unlink(missing_ok=True)
            meta.write_text(json.dumps(nova))
            return alvo
    except HTTPError as e:
        if e.code==304 and velho:return alvo
        if e.code==404 and not alvo.exists():return None
        raise

def coletar(meses,de,ate,cache,baixador=baixar):
    if len(meses)!=len(set(meses)) or not 1<=len(meses)<=2:raise ValueError('Use um ou dois meses explícitos')
    if (date.fromisoformat(ate)-date.fromisoformat(de)).days not in range(63):raise ValueError('Período incremental inválido')
    resultados=[]; compras=[]
    for m in sorted(meses):
        x=baixador(cache,m,'item_resultado')
        if x is None:continue
        y=baixador(cache,m,'compra')
        if y is None:raise ValueError('Partição sem arquivo de compras para reconciliar')
        resultados.append(x);compras.append(y)
    if not resultados:raise SemPartes('Nenhuma partição oficial disponível')
    p=reconcile(resultados,de,ate,compras)
    if p['national_coverage_proved'] or not p['days'] or len(p['days'])!=len(p['daily_indicators']):
        raise SemPartes('Recorte sem pares verificados')
    return {'panorama':{'versao':1,'escopo':'parcial','dias':p['days'],
                       'reconciliacao':{'fonte':'SEGES/PNCP','de':de,'ate':ate,
                                        'resultados':p['archives'],'compras':p['purchase_archives']}},
            'indicadores':{'versao':1,'dias':p['daily_indicators']}}

def mes_anterior(m):
    a,n=map(int,particao(m))
    return f'{a-1}-12' if n==1 else f'{a}-{n-1:02d}'

def coletar_janela(de,ate,cache,baixador=baixar):
    """Recorte do mês anterior até hoje. Cada mês é sempre montado com os MESMOS arquivos: o do próprio mês e o do
    anterior, onde ficam as compras publicadas antes e homologadas depois (cerca de 2/3 do mês). Ler só os arquivos
    da janela fazia os números do mês encolherem na virada, e a validação recusava a carga o mês inteiro."""
    ini,fim=date.fromisoformat(de),date.fromisoformat(ate)
    meses=[f'{n//12}-{n%12+1:02d}' for n in range(ini.year*12+ini.month-1,fim.year*12+fim.month)]
    if not 1<=len(meses)<=2:raise ValueError('Período incremental inválido')
    lidos={}
    def uma_vez(c,m,t):
        if (m,t) not in lidos:lidos[m,t]=baixador(c,m,t)
        return lidos[m,t]
    dias,indicadores,resultados,compras=[],[],[],[]
    for i,m in enumerate(meses):
        ultimo=fim if i==len(meses)-1 else date.fromisoformat(meses[i+1]+'-01')-timedelta(1)
        # Sem o arquivo do mês anterior o número sairia menor do que o real: melhor manter a versão ativa.
        if uma_vez(cache,mes_anterior(m),'item_resultado') is None:raise ValueError('Partição anterior ausente')
        try:r=coletar([mes_anterior(m),m],max(de,m+'-01'),str(ultimo),cache,uma_vez)
        except SemPartes:
            if i==0:raise
            continue   # começo do mês: ainda sem resultado publicado
        p=r['panorama'];dias+=p['dias'];indicadores+=r['indicadores']['dias']
        for alvo,k in ((resultados,'resultados'),(compras,'compras')):
            alvo+=[h for h in p['reconciliacao'][k] if h not in alvo]
    return {'panorama':{'versao':1,'escopo':'parcial','dias':dias,
                       'reconciliacao':{'fonte':'SEGES/PNCP','de':de,'ate':ate,'resultados':resultados,'compras':compras}},
            'indicadores':{'versao':1,'dias':indicadores}}

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--de',required=True);p.add_argument('--ate',required=True)
    p.add_argument('--cache',required=True);p.add_argument('meses',nargs='+')
    a=p.parse_args()
    print(json.dumps(coletar(a.meses,a.de,a.ate,a.cache),ensure_ascii=False,separators=(',',':')))
