import importlib.util, tempfile, unittest
from unittest.mock import patch
from pathlib import Path
from urllib.error import HTTPError
s=importlib.util.spec_from_file_location('coleta',Path(__file__).with_name('coletar-candidata-homologadas.py'))
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Coleta(unittest.TestCase):
 def test_reconciliacao_registra_arquivos_efetivamente_lidos(self):
  p={'national_coverage_proved':False,'days':[{'day':'2026-11-01'}],
     'daily_indicators':[{'day':'2026-11-01'}],'archives':['a'*64],'purchase_archives':['b'*64]}
  with patch.object(m,'reconcile',return_value=p):
   r=m.coletar(['2026-11'],'2026-11-01','2026-11-20','unused',lambda *args:'arquivo.zip')
  self.assertEqual(r['panorama']['reconciliacao'],{'fonte':'SEGES/PNCP','de':'2026-11-01',
    'ate':'2026-11-20','resultados':['a'*64],'compras':['b'*64]})
 def test_urlescopada(self):
  self.assertEqual(m.url('2026-11','compra'),'https://repositorio.dados.gov.br/seges/comprasgov/pncp/2026/11/compra_2026_11.csv.zip')
  with self.assertRaises(ValueError): m.url('../../secret','compra')
  with self.assertRaises(ValueError): m.url('2026-11','editais')
 def test_nao_trata_erro_como_base_vazia(self):
  with tempfile.TemporaryDirectory() as d:
   def missing(req,timeout):raise HTTPError(req.full_url,404,'absent',None,None)
   self.assertIsNone(m.baixar(d,'2026-12','compra',missing))
   with self.assertRaisesRegex(ValueError,'Nenhuma partição'): m.coletar(['2026-12'],'2026-12-01','2026-12-09',d,lambda *_:None)
   with self.assertRaisesRegex(ValueError,'Período incremental'): m.coletar(['2026-12'],'2025-01-01','2026-12-09',d,lambda *_:None)
 def test_particao_faltante_nunca_mistura_metadados(self):
  with tempfile.TemporaryDirectory() as d:
   with self.assertRaisesRegex(ValueError,'sem arquivo de compras'):
    m.coletar(['2026-11'],'2026-11-01','2026-11-20',d,lambda _c,_m,t:'res.zip' if t=='item_resultado' else None)
if __name__=='__main__':unittest.main()
