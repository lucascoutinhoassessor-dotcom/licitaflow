import csv
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

spec=importlib.util.spec_from_file_location('oficial',Path(__file__).with_name('importar-pca-csv-piloto.py'))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class ImportaPCA(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.p=Path(self.tmp.name)
        self.pacote={'cnpj':'42498733000148','ano':2027,'arquivoCsvOriginal':'42498733000148 - Exemplo - 2027.csv','csv':'itens.csv',
            'unidades':[{'consolidado':'unidade.json','listaUnidades':'orgaos.json'}]}
        self.meta={'cnpj':self.pacote['cnpj'],'anoPca':2027,'numeroControlePNCP':'42498733000148-0-000001/2027',
            'codigoUnidade':'986001','sequencialPca':1,'razaoSocial':'Exemplo','quantidade':1,'uf':'RJ'}
        self.gravar_meta()
        self.row={'UASG':'986001','Id do item no PCA':'1','Descrição do Item':'Teste; com\nquebra e aspas "duplas"',
            'Data Desejada':'01/01/2027','Valor Total Estimado (R$)':'2.836.251,9900','Quantidade Estimada':'1,0000'}
        self.gravar_csv(self.row)
    def gravar_meta(self):
        (self.p/'unidade.json').write_text(json.dumps(self.meta))
        (self.p/'orgaos.json').write_text(json.dumps([{**self.meta,'esfera':'M'}]))
    def gravar_csv(self,*rows):
        buf=io.StringIO(newline='')
        w=csv.DictWriter(buf,fieldnames=m.CAMPOS,delimiter=';'); w.writeheader()
        for r in rows:
            w.writerow(r)
        (self.p/'itens.csv').write_text(buf.getvalue(),encoding='utf-8-sig')
    def converter(self):
        return m.converter({'dataColeta':'2026-12-09','orgaos':[self.pacote]},self.p)
    def test_csv_bom_campos_com_ponto_virgula_quebra_aspas(self):
        r=self.converter()
        self.assertEqual(r['escopo'],'parcial')
        self.assertEqual(r['itens'][0]['descricao'],self.row['Descrição do Item'])
        self.assertEqual(r['itens'][0]['valorEstimado'],2836251.99)
        self.assertEqual(r['itens'][0]['dataDesejada'],'2027-01-01')
        self.assertEqual(r['itens'][0]['uf'],'RJ')
    def test_nao_aceita_uf_por_inferencia(self):
        self.meta.pop('uf')
        self.gravar_meta()
        with self.assertRaises(ValueError): self.converter()
    def test_registro_incorreto_nao_pertence_a_unidade(self):
        self.gravar_csv({**self.row,'UASG':'outro'})
        with self.assertRaises(ValueError): self.converter()
    def test_duplicata_e_corte_de_coleta(self):
        self.gravar_csv(self.row,self.row)
        with self.assertRaisesRegex(ValueError,'duplicado'): self.converter()
        self.meta['quantidade']=2
        self.gravar_meta(); self.gravar_csv(self.row)
        with self.assertRaisesRegex(ValueError,'reconcilia'): self.converter()
    def test_linha_sem_descricao_conta_para_reconciliacao_mas_nao_inventa_item(self):
        self.gravar_csv({**self.row,'Descrição do Item':' '})
        r=self.converter()
        self.assertEqual(r['itens'],[])
        self.assertEqual(r['coberturaCsv'][0]['linhasLidas'],1)
        self.assertEqual(r['coberturaCsv'][0]['semDescricao'],1)

    def test_preserva_nome_oficial_pdm_quando_descricao_vazia(self):
        self.gravar_csv({**self.row,'Descrição do Item':'','Nome do PDM do Item':'Papel sulfite'})
        self.assertEqual(self.converter()['itens'][0]['descricao'],'Papel sulfite')
    def test_aceita_url_oficial_exata_quando_nome_do_download_nao_disponivel(self):
        del self.pacote['arquivoCsvOriginal']
        self.pacote['fonteCsvOficial']='https://pncp.gov.br/api/pncp/v1/orgaos/42498733000148/pca/2027/csv'
        self.assertEqual(len(self.converter()['itens']),1)
        self.pacote['fonteCsvOficial']=self.pacote['fonteCsvOficial'].replace('/2027/','/2026/')
        with self.assertRaisesRegex(ValueError,'URL oficial'):self.converter()

    def test_nulo_nunca_zero(self):
        self.gravar_csv({**self.row,'Data Desejada':'','Valor Total Estimado (R$)':'0,0000'})
        r=self.converter()
        self.assertIsNone(r['itens'][0]['valorEstimado']); self.assertIsNone(r['itens'][0]['dataDesejada'])

if __name__ == '__main__': unittest.main()
