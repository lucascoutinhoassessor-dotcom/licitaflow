"""Converte índice conciliado do piloto em lotes compactos apenas para o backend."""
import gzip, hashlib, json, sqlite3, sys
from collections import defaultdict
from pathlib import Path
db, saida=map(Path,sys.argv[1:])
saida.mkdir(exist_ok=True,parents=True)
partes=defaultdict(lambda:defaultdict(list))
def salvar(nome,d):
    return (saida/nome).write_bytes(json.dumps(d,separators=(',',':')).encode())
with sqlite3.connect(db.resolve(strict=True).as_uri()+'?mode=ro',uri=True) as c:
    evidencias=[json.loads(r) for (r,) in c.execute('SELECT resumo FROM arquivo ORDER BY mes')]
    cobertura=[dict(mes=m,de=d,ate=a) for m,d,a in c.execute(
        'SELECT substr(dia,1,7),min(dia),max(dia) FROM compra GROUP BY substr(dia,1,7) ORDER BY 1')]
    total=c.execute('SELECT count(*),count(DISTINCT compra),count(DISTINCT cnpj) FROM participacao').fetchone()
    for cnpj,*colunas in c.execute("""SELECT p.cnpj,c.dia,count(DISTINCT p.compra),
          count(DISTINCT CASE WHEN p.flags=1 THEN p.compra END),
          sum(p.item<>''),sum(p.item<>'' AND p.flags=1),sum(p.item<>'' AND p.flags=2),
          sum(p.item<>'' AND p.flags=3),sum(p.item='') FROM participacao p JOIN compra c ON c.id=p.compra
          GROUP BY p.cnpj,c.dia ORDER BY p.cnpj,c.dia"""):
        chave=hashlib.sha256(cnpj.encode()).hexdigest()[:2]
        partes[chave][cnpj].append(colunas)
if sorted(m['mes'] for m in evidencias)!=[m['mes'] for m in cobertura] or sum(m['registros_participacao'] for m in evidencias)!=total[0]:
    raise ValueError('índice divergente do recibo de importação')
salvar('cobertura.json', {'v':1,'cobertura':cobertura,'total':total})
for chave,lote in sorted(partes.items()):
    payload=json.dumps(lote,separators=(',',':')).encode()
    if len(payload)>256*1024: raise ValueError('partição muito grande')
    (saida/(chave+'.json.gz')).write_bytes(gzip.compress(payload,compresslevel=9,mtime=0))
print('registros, compras, empresas',total,'partições',len(partes),'bytes',sum(p.stat().st_size for p in saida.iterdir()))
