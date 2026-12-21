import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from openpyxl import Workbook,load_workbook
from importar_referencias import importar,exportar,sha

class Piloto(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder=Path(self.tmp.name)
        self.path=self.folder/'fixture.xlsx'
        w=Workbook(); s=w.active; s.title='Teste'
        s.append(['UF: RJ','Março/2026','Sem desoneração'])
        s.append(['Código','Descrição','Unidade','Preço','Situação'])
        s.append(['001','Composição sintética A','m²','3.025,10','Com custo'])
        s.append(['002','Composição sintética B','un',None,'Sem custo'])
        s.append(['003','Composição sintética C','un',0,'Com custo'])
        s.append(['004','Composição sintética D','m',12.3,'Sem custo'])
        w.save(self.path)
        link='https://www.caixa.gov.br/sinapi'
        self.perfil=dict(fonte='SINAPI',uf='RJ',regime='sem_desoneracao',competencia='2026-03',revisao='fixture',
            fixture=True,url=link,nota_url=link,notas_conferidas_em='2026-12-10',autorizacao_precos='permitidos',cabecalho=2,
            inicio=3,aba='Teste',sha256=sha(self.path),provas={'A1':'UF: RJ','B1':'Março/2026','C1':'Sem desoneração'},
            colunas={campo:dict(coluna=c,titulo=t) for campo,c,t in zip(['codigo','descricao','unidade','custo','situacao'],'ABCDE',['Código','Descrição','Unidade','Preço','Situação'])})
    def test_fonte_referencia(self):
        doc=importar(self.path,self.perfil)
        self.assertEqual(doc['estado'],'fixture')
        self.assertEqual(doc['contagens'],dict(disponivel=1,indisponivel=2,zero_na_fonte_nao_validado=1))
        self.assertEqual([j['custo_serie_decimal'] for j in doc['itens']],['3025.10',None,None,None])
        self.assertEqual(doc['itens'][0]['codigo'],'001')
    def test_aviso_da_fonte_prevalece(self):
        self.perfil['autorizacao_precos']='indisponiveis'
        r=importar(self.path,self.perfil)
        self.assertEqual(r['contagens'],{'lote_sem_precos_confirmados':4})
        self.assertTrue(all(i['custo_serie_decimal'] is None for i in r['itens']))
    def test_rejeita_sha_incorreto(self):
        self.perfil['sha256']='f'*64
        with self.assertRaisesRegex(ValueError,'checksum'):
            importar(self.path,self.perfil)
    def test_rejeita_metas_ou_header_inconsistentes(self):
        p=deepcopy(self.perfil);p['provas']['A1']='UF: SP'
        with self.assertRaisesRegex(ValueError,'Metadados'):
            importar(self.path,p)
        p=deepcopy(self.perfil);p['colunas']['custo']['titulo']='Substituído'
        with self.assertRaisesRegex(ValueError,'Cabeçalho'):
            importar(self.path,p)
    def test_rejeita_status_da_fonte_ausente(self):
        self.perfil['colunas'].pop('situacao')
        with self.assertRaisesRegex(ValueError,'campo de situação'):
            importar(self.path,self.perfil)
    def test_rejeita_site_nao_oficial(self):
        self.perfil['url']='https://www.caixa.gov.br.example.com'
        with self.assertRaisesRegex(ValueError,'oficial'):
            importar(self.path,self.perfil)
    def test_codigo_duplicado_rejeitado(self):
        w=load_workbook(self.path);w.active.append(['001','Composição duplicada','un',12,'Com custo']);w.save(self.path)
        self.perfil['sha256']=sha(self.path)
        with self.assertRaisesRegex(ValueError,'duplicado'):
            importar(self.path,self.perfil)
    def test_revisao_imutavel_e_idempotente(self):
        doc=importar(self.path,self.perfil); dest=self.folder/'versions'
        old=exportar(doc,dest); same=exportar(doc,dest)
        self.assertEqual(old,same)
        new=deepcopy(doc);new['meta']['revisao']='fix2'
        self.assertNotEqual(exportar(new,dest),old)
        self.assertEqual(len(list(dest.iterdir())),2)
        altered=deepcopy(doc);altered['meta']['nota_url']='https://www.caixa.gov.br/alterada'
        with self.assertRaisesRegex(ValueError,'não substituída'):
            exportar(altered,dest)
        self.assertEqual(json.loads(old.read_bytes()),doc)
    def test_real_exige_pacote_e_origem(self):
        p=deepcopy(self.perfil);p['fixture']=False;p['revisao']='primeira'
        with self.assertRaisesRegex(ValueError,'publicação oficial'):
            importar(self.path,p)

if __name__=='__main__':unittest.main()
