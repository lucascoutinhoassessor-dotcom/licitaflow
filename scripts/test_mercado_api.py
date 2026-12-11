"""Testes da carga diária da Análise de mercado (sem rede). Uso: python3 scripts/test_mercado_api.py"""
import gzip, json, sys, tempfile, unittest
from datetime import date
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import mercado_api as m


def res(controle='00000368000150-1-000074/2026', item=1, seq=1, uf='SP', valor=100.0, **x):
    r = {'numeroControlePNCPCompra': controle, 'numeroItemPncp': item, 'sequencialResultado': seq, 'unidadeOrgaoUfSigla': uf,
         'valorTotalHomologado': valor, 'situacaoCompraItemResultadoId': 1, 'dataCancelamentoPncp': None, 'indicadorSubcontratacao': False,
         'moedaEstrangeiraId': None, 'ordemClassificacaoSrp': 1, 'dataResultadoPncp': '2026-11-03T00:00:00', 'dataAtualizacaoPncp': '2026-11-03T10:00:00',
         'idCompra': '99019205000802026', 'orgaoEntidadeCnpj': '00000368000150', 'niFornecedor': '47208666000101'}
    r.update(x)
    return r


class Resumo(unittest.TestCase):
    def test_regras(self):
        linhas = [
            res(valor=100), res(item=2, valor=50.5, niFornecedor='11111111000191'),
            res(item=3, valor=999, situacaoCompraItemResultadoId=2),                 # cancelado
            res(item=4, valor=999, ordemClassificacaoSrp=2),                         # segundo colocado em SRP
            res(item=5, valor=999, indicadorSubcontratacao=True),
            res(item=6, valor=999, dataResultadoPncp='2026-11-04T00:00:00'),         # outro dia
            res(item=1, valor=70, dataAtualizacaoPncp='2026-11-03T12:00:00'),        # versão mais nova do item 1
            res(controle='00394460000141-1-000001/2026', valor=30, uf='RJ', idCompra='15000106000012026', orgaoEntidadeCnpj='00394460000141', ordemClassificacaoSrp=None),
        ]
        r = m.resumir_dia(date(2026, 11, 3), linhas, len(linhas))
        self.assertEqual(r['ufs']['SP']['resultados'], 2)
        self.assertEqual(r['ufs']['SP']['valor'], '120.5')
        self.assertEqual(r['ufs']['SP']['empresas'], ['11111111000191', '47208666000101'])
        self.assertEqual(r['ufs']['SP']['compras']['00000368000150-1-000074/2026'][1], 'Pregão - Eletrônico')
        self.assertEqual(r['ufs']['RJ']['compras']['00394460000141-1-000001/2026'][1], 'Dispensa')


class Publicacao(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        m.DIAS, m.ORGAOS = self.tmp / 'dias', self.tmp / 'orgaos.json'
        m.MODALIDADES_CACHE = self.tmp / 'modalidades.json'
        m.SAIDA_PANORAMA, m.SAIDA_INDICADORES = self.tmp / 'p.json', self.tmp / 'i.json'
        m.ORGAOS.write_text(json.dumps({'00000368000150': ['E', 'E'], '00394460000141': ['F', 'E']}))
        m.SAIDA_PANORAMA.write_text(json.dumps({'versao': 1, 'escopo': 'parcial', 'dias': [
            {'day': '2025-12-01', 'uf': 'SP', 'amount': '10.00000000', 'outcomes': 1}, {'day': '2026-09-01', 'uf': 'SP', 'amount': '5.00000000', 'outcomes': 1}]}))
        m.SAIDA_INDICADORES.write_text(json.dumps({'versao': 1, 'dias': [
            {'day': '2025-12-01', 'uf': 'SP', 'compras': [7], 'orgaos': [3], 'eixos': {'esfera': [], 'poder': [], 'modalidade': []}},
            {'day': '2026-09-01', 'uf': 'SP', 'compras': [9], 'orgaos': [4], 'eixos': {'esfera': [], 'poder': [], 'modalidade': []}}]}))

    def test_janela_meses_antigos_e_ids(self):
        for d, linhas in [(date(2026, 11, 3), [res(), res(item=2), res(controle='00394460000141-1-000001/2026', uf='RJ', orgaoEntidadeCnpj='00394460000141', idCompra='15000106000012026')]),
                          (date(2026, 11, 4), [res(dataResultadoPncp='2026-11-04T00:00:00')])]:
            m.gravar_dia(m.resumir_dia(d, linhas, len(linhas)))
        m.gravar_dia(m.resumir_dia(date(2026, 11, 5), [], 0))   # dia ainda não publicado pelo governo
        info = m.publicar(date(2026, 12, 11))
        self.assertEqual((info['de'], info['ate'], info['dias']), ('2026-11-03', '2026-11-04', 2))
        p = json.loads(m.SAIDA_PANORAMA.read_text())
        i = json.loads(m.SAIDA_INDICADORES.read_text())
        self.assertEqual([(d['day'], d['uf']) for d in p['dias']], [('2025-12-01', 'SP'), ('2026-11-03', 'RJ'), ('2026-11-03', 'SP'), ('2026-11-04', 'SP')])
        self.assertEqual([(d['day'], d['uf']) for d in i['dias']], [(d['day'], d['uf']) for d in p['dias']])
        sp3, sp4 = i['dias'][2], i['dias'][3]
        self.assertEqual(sp3['compras'], sp4['compras'])       # mesma compra em dois dias: mesmo identificador
        self.assertGreater(sp3['compras'][0], 7)                # sem colidir com os identificadores antigos
        self.assertEqual(sp3['eixos']['esfera'], [{'id': 'E', 'valor': '200.00000000'}])
        for d in i['dias'][1:]:
            for partes in d['eixos'].values():
                self.assertEqual(sum(float(x['valor']) for x in partes), float(next(x for x in p['dias'] if (x['day'], x['uf']) == (d['day'], d['uf']))['amount']))

    def test_modalidade_que_falta_vem_da_consulta_da_compra(self):
        chamadas = []
        original = m.baixar_json
        m.baixar_json = lambda url, **k: chamadas.append(url) or {'modalidadeNome': 'Credenciamento'}
        try:
            m.gravar_dia(m.resumir_dia(date(2026, 11, 3), [res(controle='29172467000109-1-000073/2027', idCompra='99019200000732027', orgaoEntidadeCnpj='29172467000109')], 1))
            m.ORGAOS.write_text(json.dumps({'29172467000109': ['M', '']}))
            m.publicar(date(2026, 12, 11))
            m.publicar(date(2026, 12, 11))   # a segunda vez usa o cache
        finally:
            m.baixar_json = original
        self.assertEqual(chamadas, ['https://pncp.gov.br/api/consulta/v1/orgaos/29172467000109/compras/2027/73'])
        i = json.loads(m.SAIDA_INDICADORES.read_text())
        self.assertEqual(i['dias'][-1]['eixos']['modalidade'], [{'id': 'Credenciamento', 'valor': '100.00000000'}])

    def test_queda_grande_mantem_leitura_anterior(self):
        d = date(2026, 11, 3)
        m.gravar_dia(m.resumir_dia(d, [res(item=n) for n in range(1, 11)], 10))
        self.assertTrue(m.gravar_dia(m.resumir_dia(d, [res(item=1)], 1)).startswith('mantido'))
        antigo = json.loads(gzip.decompress(m.arquivo_dia(d).read_bytes()))
        self.assertEqual(antigo['ufs']['SP']['resultados'], 10)


if __name__ == '__main__':
    unittest.main(verbosity=1)
