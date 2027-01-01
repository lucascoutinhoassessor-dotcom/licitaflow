"""Testes da carga diária da Análise de mercado (sem rede). Uso: python3 scripts/test_mercado_api.py"""
import base64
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
        f = r['fornecedores']['47208666000101']
        self.assertEqual(f['c'], {'00000368000150-1-000074/2026': [1, '70'], '00394460000141-1-000001/2026': [1, '30']})
        self.assertEqual(r['fornecedores']['11111111000191']['c'], {'00000368000150-1-000074/2026': [1, '50.5']})


class Coleta(unittest.TestCase):
    def test_rejeita_total_invalido_e_falta_por_duplicacao(self):
        from unittest.mock import patch
        for retorno in [{'resultado': []}, {'totalRegistros': 2, 'resultado': [res(), res()]},
                        {'totalRegistros': 1, 'resultado': []}]:
            with patch.object(m, 'baixar_json', return_value=retorno):
                with self.assertRaises(ValueError):
                    m.resultados_do_dia(date(2026, 11, 3))

    def test_uma_falha_ou_queda_impede_sucesso_global(self):
        for linha in ('2026-12-01 ERRO: timeout', 'mantido (nova leitura com 1 resultados, antes 30)'):
            with self.assertRaises(RuntimeError):
                m.conferir_leituras(['sem mudança', linha])

    def test_ausencia_nao_se_confunde_com_dia_vazio(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as pasta, patch.object(m,'DIAS', Path(pasta)):
            m.gravar_dia(m.resumir_dia(date(2026,11,1), [], 0))
            self.assertEqual(m.dias_ausentes('2026-11', date(2026,11,3)), [date(2026,11,2)])


    def test_divide_por_faixa_de_valor_ate_caber_numa_pagina(self):
        import urllib.parse
        base = [res(item=i, valor=float(i)) for i in range(1, 1201)]
        consultas = []
        def falsa(url, **k):
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(url).query))
            de, ate = float(q['valorTotalHomologadoInicial']), float(q['valorTotalHomologadoFinal'])
            sel = [r for r in base if de <= r['valorTotalHomologado'] <= ate]
            consultas.append((de, ate))
            return {'resultado': sel[:500], 'totalRegistros': len(sel)}
        original = m.baixar_json
        m.baixar_json = falsa
        try:
            linhas, n = m.resultados_do_dia(date(2026, 11, 3))
        finally:
            m.baixar_json = original
        self.assertEqual(n, 1200)
        self.assertEqual(sorted(r['numeroItemPncp'] for r in linhas), list(range(1, 1201)))
        self.assertGreater(len(consultas), 3)


class Publicacao(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        m.DIAS, m.ORGAOS = self.tmp / 'dias', self.tmp / 'orgaos.json'
        m.MODALIDADES_CACHE = self.tmp / 'modalidades.json'
        m.MESES_SAIDA = self.tmp / 'meses'
        m.ORGAOS.write_text(json.dumps({'00000368000150': ['E', 'E'], '00394460000141': ['F', 'E']}))

    def mes(self, mes):
        return json.loads(gzip.decompress(m.arquivo_mes(mes).read_bytes()))

    def test_arquivo_por_mes_com_chaves_estaveis(self):
        for d, linhas in [(date(2026, 11, 3), [res(), res(item=2), res(controle='00394460000141-1-000001/2026', uf='RJ', orgaoEntidadeCnpj='00394460000141', idCompra='15000106000012026')]),
                          (date(2026, 12, 1), [res(dataResultadoPncp='2026-12-01T00:00:00')])]:
            m.gravar_dia(m.resumir_dia(d, linhas, len(linhas)))
        m.gravar_dia(m.resumir_dia(date(2026, 12, 2), [], 0))   # dia ainda não publicado pelo governo
        info = m.publicar(date(2026, 12, 11), meses=['2026-11', '2026-12'])
        self.assertEqual((info['de'], info['ate'], info['dias'], info['gravados']), ('2026-11-03', '2026-12-01', 2, ['2026-11', '2026-12']))
        nov, dez = self.mes('2026-11'), self.mes('2026-12')
        self.assertEqual([(d['day'], d['uf']) for d in nov['dias']], [('2026-11-03', 'RJ'), ('2026-11-03', 'SP')])
        sp_nov, sp_dez = nov['dias'][1], dez['dias'][0]
        self.assertEqual(sp_nov['h']['compras'], sp_dez['h']['compras'])   # mesma compra em meses diferentes: mesma chave
        self.assertEqual(len(base64.b64decode(sp_nov['h']['compras'])), 4)
        self.assertEqual(sp_nov['eixos']['esfera'], [{'id': 'E', 'valor': '200.00000000'}])
        self.assertEqual(sum(float(x['valor']) for x in sp_nov['eixos']['modalidade']), float(sp_nov['amount']))
        # Sem mudança, nada é regravado.
        self.assertEqual(m.publicar(date(2026, 12, 11), meses=['2026-11', '2026-12'])['gravados'], [])

    def test_compra_de_valor_absurdo_fica_fora_das_somas(self):
        linhas = [res(), res(controle='08755269000190-1-000006/2026', idCompra='1', orgaoEntidadeCnpj='08755269000190', valor=108_720_000_000.0)]
        m.gravar_dia(m.resumir_dia(date(2026, 11, 3), linhas, 2))
        from unittest.mock import patch
        respostas = {
            m.PNCP_ORGAO.format('08755269000190'): {'esferaId': 'M', 'poderId': 'E'},
            m.PNCP_COMPRA.format('08755269000190', '2026', 6): {'modalidadeNome': 'Credenciamento'},
        }
        with patch.object(m, 'baixar_json', side_effect=lambda url, **kwargs: respostas[url]) as baixar:
            m.publicar(date(2026, 12, 11), meses=['2026-11'])
        self.assertEqual({chamada.args[0] for chamada in baixar.call_args_list}, set(respostas))
        d = self.mes('2026-11')['dias'][0]
        self.assertEqual((d['amount'], d['outcomes']), ('100.00000000', 2))
        self.assertEqual(d['suspeitas'], {'compras': 1, 'valor': '108720000000.00'})
        self.assertEqual(sum(float(x['valor']) for x in d['eixos']['modalidade']), 100.0)
        self.assertEqual(len(base64.b64decode(d['h']['compras'])), 8)   # a compra continua contada

    def test_indice_de_empresas_por_mes(self):
        m.EMPRESAS_SAIDA = self.tmp / 'empresas'
        linhas = [res(), res(item=2, valor=50), res(controle='00394460000141-1-000001/2026', uf='RJ', orgaoEntidadeCnpj='00394460000141', idCompra='15000106000012026', valor=2e9),
                  res(item=3, niFornecedor='12345678901')]   # pessoa física fica de fora
        m.gravar_dia(m.resumir_dia(date(2026, 11, 3), linhas, len(linhas)))
        info = m.publicar_empresas(['2026-11'], date(2026, 12, 11))
        self.assertEqual((info['gravados'], info['empresas_mes']), (['2026-11'], 1))
        p = json.loads(gzip.decompress((m.EMPRESAS_SAIDA / '2026-11' / f"{m.parte_empresa('47208666000101')}.json.gz").read_bytes()))
        e = p['empresas']['47208666000101']
        self.assertEqual(len(list((m.EMPRESAS_SAIDA / '2026-11').glob('*.json.gz'))), 16)
        self.assertEqual([[c[0], p['orgaos'][c[1]], c[2], p['modalidades'][c[3]], c[4], c[5]] for c in e['c']],
                         [[3, '00000368000150', 'SP', 'Pregão - Eletrônico', 2, 150.0], [3, '00394460000141', 'RJ', 'Dispensa', 1, None]])
        self.assertEqual(m.publicar_empresas(['2026-11'], date(2026, 12, 11))['gravados'], [])
        # Mês com dia ainda na versão 1 não sai pela metade.
        d = m.resumir_dia(date(2026, 10, 5), [res(dataResultadoPncp='2026-10-05T00:00:00')], 1); d['v'] = 1; del d['fornecedores']
        m.gravar_dia(d)
        self.assertEqual(m.publicar_empresas(['2026-10'], date(2026, 12, 11))['pulados'], ['2026-10'])

    def test_dia_primeiro_nao_falha_por_falta_do_mes_novo(self):
        from unittest.mock import patch
        for hoje, esperado in ((date(2027, 1, 1), ['2026-12']), (date(2027, 1, 2), ['2026-12', '2027-01'])):
            with patch.object(m, 'hoje_brt', return_value=hoje), patch.object(m, 'coletar', return_value=[]), \
                 patch.object(m, 'dias_ausentes', return_value=[]), patch.object(m, 'baixar_itens_seges', return_value=[]), \
                 patch.object(m, 'publicar', return_value={}), \
                 patch.object(m, 'publicar_empresas', return_value={'pulados': []}) as empresas:
                m.diario()
            self.assertEqual(empresas.call_args.args[0], esperado)

    def test_meses_fechados_ficam_e_abertos_sao_refeitos(self):
        m.MESES_SAIDA.mkdir(parents=True)
        for mes in m.meses_entre(date(2024, 1, 1), date(2026, 10, 1)):
            m.arquivo_mes(mes).write_bytes(b'x')
        self.assertEqual(m.meses_a_refazer(date(2026, 12, 11)), ['2026-11', '2026-12'])
        m.arquivo_mes('2025-03').unlink()
        self.assertEqual(m.meses_a_refazer(date(2026, 12, 11)), ['2025-03', '2026-11', '2026-12'])
        self.assertEqual(m.inicio_janela(date(2026, 12, 11)), date(2024, 1, 1))
        self.assertEqual(m.inicio_janela(date(2028, 5, 2)), date(2025, 6, 1))

    def test_modalidade_que_falta_vem_da_consulta_da_compra(self):
        chamadas = []
        original = m.baixar_json
        m.baixar_json = lambda url, **k: chamadas.append(url) or {'modalidadeNome': 'Credenciamento'}
        try:
            m.gravar_dia(m.resumir_dia(date(2026, 11, 3), [res(controle='29172467000109-1-000073/2027', idCompra='99019200000732027', orgaoEntidadeCnpj='29172467000109')], 1))
            m.ORGAOS.write_text(json.dumps({'29172467000109': ['M', '']}))
            m.publicar(date(2026, 12, 11), meses=['2026-11'])
            m.publicar(date(2026, 12, 11), meses=['2026-11'])   # a segunda vez usa o cache
        finally:
            m.baixar_json = original
        self.assertEqual(chamadas, ['https://pncp.gov.br/api/consulta/v1/orgaos/29172467000109/compras/2027/73'])
        self.assertEqual(self.mes('2026-11')['dias'][-1]['eixos']['modalidade'], [{'id': 'Credenciamento', 'valor': '100.00000000'}])

    def test_queda_grande_mantem_leitura_anterior(self):
        d = date(2026, 11, 3)
        m.gravar_dia(m.resumir_dia(d, [res(item=n) for n in range(1, 11)], 10))
        self.assertTrue(m.gravar_dia(m.resumir_dia(d, [res(item=1)], 1)).startswith('mantido'))
        antigo = json.loads(gzip.decompress(m.arquivo_dia(d).read_bytes()))
        self.assertEqual(antigo['ufs']['SP']['resultados'], 10)


if __name__ == '__main__':
    unittest.main(verbosity=1)
