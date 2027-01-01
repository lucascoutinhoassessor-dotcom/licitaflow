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
 def janela(self,de,ate,ausentes=(),vazios=()):
  baixados=[];chamadas=[]
  def baixador(_c,m,t):
   baixados.append((m,t));return None if m in ausentes else f'{m}-{t}'
  def reconcile(res,ini,fim,compras):
   chamadas.append((res,ini,fim))
   dias=[] if ini[:7] in vazios else [{'day':ini}]
   return {'national_coverage_proved':False,'days':dias,'daily_indicators':dias,'archives':list(res),'purchase_archives':list(compras)}
  with patch.object(m,'reconcile',side_effect=reconcile):return m.coletar_janela(de,ate,'x',baixador),baixados,chamadas
 def test_virada_do_mes_usa_os_mesmos_arquivos(self):
  _,_,antes=self.janela('2026-11-01','2026-12-31')
  r,baixados,depois=self.janela('2026-12-01','2027-01-10')
  dez=['2026-11-item_resultado','2026-12-item_resultado']
  self.assertEqual(antes[1],(dez,'2026-12-01','2026-12-31'))
  self.assertEqual(depois[0],antes[1])
  self.assertEqual([d['day'] for d in r['panorama']['dias']],['2026-12-01','2027-01-01'])
  self.assertEqual(len(r['panorama']['reconciliacao']['resultados']),3)
  self.assertEqual(len(baixados),len(set(baixados)))
 def test_dia_primeiro_sem_arquivo_nem_resultado_do_mes_novo(self):
  r,_,_=self.janela('2026-12-01','2027-01-01',ausentes=('2027-01',),vazios=('2027-01',))
  self.assertEqual([d['day'] for d in r['panorama']['dias']],['2026-12-01'])
 def test_arquivo_anterior_ausente_nao_publica_numero_menor(self):
  with self.assertRaisesRegex(ValueError,'anterior ausente'):self.janela('2026-12-01','2027-01-10',ausentes=('2026-11',))
if __name__=='__main__':unittest.main()
