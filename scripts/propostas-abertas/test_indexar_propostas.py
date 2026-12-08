import csv
import io
from pathlib import Path
import sqlite3
import tempfile
import unittest
import zipfile
from indexar_propostas import CAMPOS, SCHEMA, consultar, indexar

class IndiceTeste(unittest.TestCase):
    def test_substitui_lote_sem_duplicar_e_ignora_cpf(self):
        with tempfile.TemporaryDirectory() as pasta, sqlite3.connect(':memory:') as db:
            db.executescript(SCHEMA)
            arquivo = Path(pasta) / 'amostra.zip'
            def zipar(dados):
                texto = io.StringIO()
                w = csv.DictWriter(texto, fieldnames=sorted(CAMPOS), delimiter=';')
                w.writeheader()
                w.writerows(dados)
                with zipfile.ZipFile(arquivo, 'w') as zip:
                    zip.writestr('propostas-2026-03.csv', texto.getvalue())
            base = dict(id='1', id_compra='12345678901234567',
                        numero_controle_pncp='12345678000199-1-1/2026', numero_item='1',
                        identificacao_participante='48.040.995/0001-40', classificacao='5', situacao_proposta='')
            pessoa = dict(base, id='2', identificacao_participante='11122233344')
            zipar([base, pessoa])
            self.assertEqual(indexar(db, arquivo, '2026-03')['ids_nao_empresariais_ignorados'], 1)
            self.assertEqual(consultar(db, '48040995000140')['compras_com_colocacao_acima_de_1_em_algum_item'], 1)
            zipar([dict(base, classificacao='1')])
            indexar(db, arquivo, '2026-03')
            a = consultar(db, '48040995000140')
            self.assertEqual(a['propostas'], 1)
            self.assertEqual(a['compras_com_colocacao_acima_de_1_em_algum_item'], 0)
            self.assertEqual(a['meses_indexados'], ['2026-03'])

if __name__=='__main__':
    unittest.main()
