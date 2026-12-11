"""Internal, authenticated SEGES adapter. Only derived public aggregates leave it."""
from datetime import date, datetime
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler
from importlib.util import spec_from_file_location, module_from_spec
import json, os, sys, tempfile
from pathlib import Path
from zoneinfo import ZoneInfo

scripts = Path(__file__).resolve().parent.parent / 'scripts'
sys.path.insert(0, str(scripts))
spec = spec_from_file_location('seg_mercado_artefatos', scripts / 'coletar-candidata-homologadas.py')
modulo = module_from_spec(spec)
spec.loader.exec_module(modulo)
coletar = modulo.coletar

def calcular(payload, hoje, cache):
    inicio = date.fromisoformat(payload['de'])
    if str(inicio) != payload['de'] or not 0 <= (hoje - inicio).days <= 62:
        raise ValueError('intervalo')
    if (hoje.year*12+hoje.month)-(inicio.year*12+inicio.month) > 1:
        raise ValueError('intervalo')
    meses = sorted({str(inicio)[:7],str(hoje)[:7]})
    return coletar(meses,str(inicio),str(hoje),cache)

class handler(BaseHTTPRequestHandler):
    def responder(self, status, corpo):
        dados = json.dumps(corpo,separators=(',',':'),ensure_ascii=False).encode()
        if len(dados)>4_000_000:
            status,dados = 503,b'{"erro":"volume"}'
        self.send_response(status)
        self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(dados)))
        self.end_headers()
        self.wfile.write(dados)
    def do_GET(self):
        self.responder(405,{'erro':'metodo'})
    def do_POST(self):
        segredo = os.environ.get('MERCADO_COLETA_TRANSPORTE','')
        valor = self.headers.get('Authorization','')
        if len(segredo)<40 or not compare_digest(valor.encode(), ('Bearer '+segredo).encode()):
            return self.responder(401,{'erro':'acesso'})
        try:
            n = int(self.headers.get('Content-Length','0'))
            if n<1 or n>128: return self.responder(400,{'erro':'entrada'})
            payload=json.loads(self.rfile.read(n))
            if not isinstance(payload,dict) or set(payload)!= {'de'}:
                return self.responder(400,{'erro':'entrada'})
            with tempfile.TemporaryDirectory(prefix='mercado-autorizado-') as cache:
                dados=calcular(payload,datetime.now(ZoneInfo('America/Sao_Paulo')).date(),cache)
            return self.responder(200,dados)
        except Exception:
            return self.responder(503,{'erro':'fonte'})
