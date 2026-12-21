import tempfile
import unittest
import hashlib
from copy import deepcopy
from pathlib import Path
from zipfile import ZipFile
from openpyxl import Workbook
from importar_sinapi_oficial import importar_sinapi, codigo_composicao
from importar_referencias import sha

A1='SINAPI - Sistema Nacional de Pesquisa de Custos e Índices da Construção Civil'
def formula(codigo,rotulo):
    return f'=HYPERLINK("#"&CELL("address",OFFSET(Analítico!$B$1,MATCH({codigo},Analítico!$B:$B,0)-1,3)),{rotulo})'

class LeituraRealista(unittest.TestCase):
    def setUp(self):
        dir_=tempfile.TemporaryDirectory()
        self.addCleanup(dir_.cleanup)
        self.pasta=Path(dir_.name)
        self.arq=self.pasta/'teste.zip'
        self.membro='SINAPI_Referência_2026_10.xlsx'
        self.w=Workbook()
        self.w.remove(self.w.active)
        self.perfil=dict(competencia='2026-10',uf='RJ',emissao='2026-11-12',notas_conferidas_em='2026-12-10',revisao='teste',
                         situacao_nota='nota_atual_nao_confirmada',url='https://www.caixa.gov.br/Downloads/SINAPI-2026-10-formato-xlsx.zip',
                         nota_url='https://www.caixa.gov.br/sinapi',membro=self.membro)
        self.base_analitico()
        for sigla,cod in [('SD','SEM DESONERAÇÃO'),('CD','COM DESONERAÇÃO')]:
            self.regional(sigla,cod)

    def comum(self,s,titulo):
        s['A1']=A1;s['A2']=titulo
        s['A3']='Mês de Referência:';s['B3']='10/2026'
        s['A4']='Data de emissão:';s['B4']='12/11/2026'

    def por_linha(self,s,i,vals):
        for j,x in enumerate(vals,1): s.cell(row=i,column=j,value=x)

    def base_analitico(self):
        s=self.w.create_sheet('Analítico')
        self.comum(s,'RELATÓRIO ANALÍTICO DE COMPOSIÇÕES')
        self.por_linha(s,10,['Grupo','Código da\nComposição','Tipo Item','Código do\nItem','Descrição','Unidade','Coeficiente','Situação'])
        self.por_linha(s,11,['Grupo X',104658,None,None,'Composição sintética A','m²',None,'COM CUSTO'])
        self.por_linha(s,12,['Grupo X',104658,'INSUMO',500,'Componente A','m²',1,'COM PREÇO'])
        self.por_linha(s,13,['Grupo X',104659,None,None,'Composição sintética B','kg',None,'SEM CUSTO'])
        self.por_linha(s,14,['Grupo X',104660,None,None,'Composição sintética C','m²',None,'COM CUSTO'])

    def regional(self,sigla,regime):
        c=self.w.create_sheet('C'+sigla); i=self.w.create_sheet('I'+sigla)
        self.comum(c,'RELATÓRIO DE CUSTOS DE COMPOSIÇÕES - ENCARGOS SOCIAIS '+regime)
        self.comum(i,'RELATÓRIO DE PREÇOS DE INSUMOS - ENCARGOS SOCIAIS '+regime)
        self.por_linha(c,9,[None,None,None,None,'BA',None,'RJ',None,'SP',None])
        self.por_linha(c,10,['Grupo','Código da\nComposição','Descrição','Unidade','Custo (R$)','%AS','Custo (R$)','%AS','Custo (R$)','%AS'])
        self.por_linha(c,11,['Grupo X',formula(104658,104658),'Composição sintética A','m²',7,0,20.25 if sigla=='SD' else 18.25,.21,99,0])
        self.por_linha(c,12,['Grupo X',formula(104659,104659),'Composição sintética B','kg',9,0,0,0,None,None])
        self.por_linha(c,13,['Grupo X',formula(104660,104660),'Composição sintética C','m²',8,0,0,0,87,0])
        self.por_linha(i,4,['Data de emissão:','12/11/2026',None,None,None,'BA','RJ','SP'])
        self.por_linha(i,10,['Classificação','Código do\nInsumo','Descrição do Insumo','Unidade','Origem de\nPreço','BA','RJ','SP'])
        self.por_linha(i,11,['MATERIAL',500,'Componente A','m²','CR',8,10,9])
        self.por_linha(i,12,['MATERIAL',501,'Componente B','m²','C',7,None,6])

    def rodar(self):
        destino=self.pasta/'amostra.xlsx'
        self.w.save(destino)
        with ZipFile(self.arq,'w') as z:z.write(destino,self.membro)
        self.perfil.update(sha256=sha(destino),pacote_sha256=sha(self.arq))
        return importar_sinapi(self.arq,self.perfil)

    def test_duas_abas_status_e_custo_dinamico(self):
        sem,com=self.rodar()
        self.assertEqual(sem['estado'],'candidato_revisao_notas')
        self.assertEqual(sem['contagens'],{'composicao':{'disponivel':1,'sem_custo_analitico':1,'sem_custo_na_uf':1},
                                         'insumo':{'disponivel':1,'sem_preco_na_uf':1}})
        self.assertEqual(sem['itens'][0]['fracao_atribuida_sp'],'0.21')
        self.assertEqual([sem['itens'][0]['custo_serie_decimal'],com['itens'][0]['custo_serie_decimal']],['20.25','18.25'])
        self.assertEqual([x['custo_serie_decimal'] for x in sem['itens'][1:]], [None,None,'10',None])

    def test_nota_de_indisponibilidade_prevalece(self):
        self.perfil['situacao_nota']='lote_sem_precos_confirmados'
        docs=self.rodar()
        self.assertTrue(all(x['estado']=='sem_precos_confirmados' for x in docs))
        self.assertTrue(all(x['custo_serie_decimal'] is None for d in docs for x in d['itens']))

    def test_formula_interna_exata_sem_executar(self):
        self.assertEqual(codigo_composicao(formula(104658,104658)),'104658')
        for x in [formula(104658,104659),'=HYPERLINK("https://example.test",104658)','=104658',0]:
            with self.assertRaises(ValueError):codigo_composicao(x)

    def test_inconsistencia_metadado_falha_fechado(self):
        self.w['CSD']['B3']='11/2026'
        with self.assertRaisesRegex(ValueError,'Competência'):
            self.rodar()

    def test_inconsistencia_descricao_falha_fechado(self):
        self.w['CCD']['C11']='Outra composição com mesmo código'
        with self.assertRaisesRegex(ValueError,'não reconciliada'):
            self.rodar()

    def test_inconsistencia_analitico_preco_falha_fechado(self):
        self.w['CCD']['G12']=1.5
        with self.assertRaisesRegex(ValueError,'contradiz'):
            self.rodar()

    def test_nao_incorpora_resultado_de_formula_de_preco(self):
        self.w['CCD']['G11']='=1+10'
        with self.assertRaisesRegex(ValueError,'não literal'):
            self.rodar()

    def test_hash_pacote_e_membro(self):
        self.rodar()
        for campo in ['sha256','pacote_sha256']:
            p=deepcopy(self.perfil);p[campo]=hashlib.sha256(b'outro').hexdigest()
            with self.assertRaises(ValueError):importar_sinapi(self.arq,p)

if __name__=='__main__':unittest.main()
