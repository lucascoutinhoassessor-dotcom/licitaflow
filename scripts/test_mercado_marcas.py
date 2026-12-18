"""Testes da carga de marcas da Análise de mercado (sem rede). Uso: python3 scripts/test_mercado_marcas.py"""
import gzip, json, sys, tempfile, unittest, urllib.parse
from datetime import date
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import mercado_marcas as m


def reg(item='1', forn='111', dia='2026-11-03', uf='SP', marca='ACME', preco=10.0, qtd=2, atual='2026-11-04T00:00:00'):
    return {'idCompraItem': item, 'niFornecedor': forn, 'dataResultado': dia, 'estado': uf, 'marca': marca,
            'precoUnitario': preco, 'quantidade': qtd, 'dataHoraAtualizacaoItem': atual}


class Resumo(unittest.TestCase):
    def test_marca_normalizada_e_descartes(self):
        self.assertEqual(m.normalizar_marca('  acme   ltda '), 'ACME LTDA')
        for v in ('', None, 'null', 'N/A', 'não se aplica', 'SEM MARCA', '---', '000'):
            self.assertEqual(m.normalizar_marca(v), '', v)

    def test_resumir_pdm(self):
        regs = [
            reg(), reg(item='2', marca='acme'),                              # mesma marca, mesmo dia/UF: soma
            reg(item='1', preco=99, atual='2026-11-01T00:00:00'),            # versão antiga do item 1: ignorada
            reg(item='3', marca='N/A'),                                      # sem marca
            reg(item='4', dia='2025-12-31'),                                 # antes da janela
            reg(item='5', uf='XX'),                                          # UF inválida
            reg(item='6', dia='2026-11-05', uf='RJ', marca='Beta', preco=2e9, qtd=1),  # valor absurdo vira 0
        ]
        self.assertEqual(m.resumir_pdm(regs, '2026-01-01', '2026-12-17'),
                         [['2026-11-03', 'SP', 'ACME', 40.0, 2], ['2026-11-05', 'RJ', 'BETA', 0.0, 1]])

    def test_paginas_rejeita_resposta_pela_metade(self):
        def baixar(url):
            p = int(urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)['pagina'][0])
            return {'resultado': [{}] * 2, 'totalRegistros': 10, 'paginasRestantes': 1 if p == 1 else 0}
        with self.assertRaises(ValueError):
            m.paginas('x', {}, baixar)

    def test_montar_meses(self):
        linhas = [['2026-11-03', 'SP', 'ACME', 40.0, 2], ['2026-11-03', 'SP', 'ACME', 10.0, 1],
                  ['2026-11-03', 'RJ', 'BETA', 5.0, 1], ['2026-10-01', 'SP', 'ACME', 1.0, 1], ['2025-01-01', 'SP', 'X', 1, 1]]
        r = m.montar_meses(linhas, {'2026-10', '2026-11'})
        self.assertEqual(sorted(r), ['2026-10', '2026-11'])
        self.assertEqual(r['2026-11']['nomes'], ['ACME', 'BETA'])
        self.assertEqual(r['2026-11']['dias'], [{'day': '2026-11-03', 'uf': 'RJ', 'm': [[1, 5.0, 1]]},
                                                {'day': '2026-11-03', 'uf': 'SP', 'm': [[0, 50.0, 3]]}])


class Rodada(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        m.HISTORICO = self.tmp / 'hist'
        m.SAIDA = m.HISTORICO / 'marcas'
        m.HISTORICO.mkdir()
        for mes in ('2026-10', '2026-11'):
            (m.HISTORICO / f'{mes}.json.gz').write_bytes(gzip.compress(b'{}'))
        self.consultas = []

    def baixar(self, url):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
        if url.startswith(m.PDMS):
            return {'resultado': [{'codigoPdm': 10}, {'codigoPdm': 20}, {'codigoPdm': 30}], 'totalRegistros': 3, 'paginasRestantes': 0}
        pdm = int(q['codigo'][0])
        self.consultas.append(pdm)
        self.assertEqual(q['dataCompraInicio'][0], '2026-04-01')  # 6 meses antes do primeiro mês publicado
        if pdm == 30:
            raise ConnectionError('fora do ar')
        regs = [reg(item=str(pdm), marca=f'M{pdm}', dia='2026-11-03')] if pdm == 10 else []
        return {'resultado': regs, 'totalRegistros': len(regs), 'paginasRestantes': 0}

    def test_so_publica_com_ciclo_completo_e_retoma(self):
        loja = m.Loja(self.tmp / 'loja')
        r = m.rodar(5, date(2026, 12, 17), self.baixar, loja)
        self.assertEqual((r['pdms'], r['consultados'], r['completa'], r['erros']), (3, 2, False, 1))
        self.assertFalse(list(m.SAIDA.glob('*.json.gz')))
        self.assertEqual(json.loads((m.SAIDA / 'estado.json').read_text())['consultados'], 2)

        # Próxima rodada: lê a loja do disco e só consulta o que falta.
        self.consultas.clear()
        loja2 = m.Loja(self.tmp / 'loja')
        loja2.janela = m.janela(date(2026, 12, 18))[2]
        self.assertEqual(m.fila(loja2, date(2026, 12, 18)), [30])
        original = self.baixar
        self.baixar = lambda url: {'resultado': [], 'totalRegistros': 0, 'paginasRestantes': 0} if 'codigo=30' in url else original(url)
        r = m.rodar(5, date(2026, 12, 18), self.baixar, loja2)
        self.assertEqual(self.consultas, [])
        self.assertTrue(r['completa'])
        self.assertEqual(r['gravados'], ['2026-11'])
        mes = json.loads(gzip.decompress((m.SAIDA / '2026-11.json.gz').read_bytes()))
        self.assertEqual(mes['nomes'], ['M10'])
        self.assertEqual(mes['dias'], [{'day': '2026-11-03', 'uf': 'SP', 'm': [[0, 20.0, 1]]}])

    def test_cadencia_de_publicacao(self):
        for mes in ('2026-08', '2026-09'):
            (m.HISTORICO / f'{mes}.json.gz').write_bytes(gzip.compress(b'{}'))
        loja = m.Loja(self.tmp / 'cad')
        loja.pdms = [1]
        loja.janela = m.janela(date(2026, 12, 1))[2]
        def dados(n):
            loja.guardar_pdm(1, [[f'2026-{mes}-02', 'SP', 'ACME', 1.0, n] for mes in ('08', '09', '10', '11')], '2026-12-01')
        dados(1)
        self.assertEqual(m.publicar(loja, date(2026, 12, 1))['gravados'], ['2026-08', '2026-09', '2026-10', '2026-11'])
        dados(2)
        self.assertEqual(m.publicar(loja, date(2026, 12, 3))['gravados'], [])                   # nada antes de 7 dias
        self.assertEqual(m.publicar(loja, date(2026, 12, 8))['gravados'], ['2026-10', '2026-11'])  # só os abertos
        self.assertEqual(m.publicar(loja, date(2026, 12, 31))['gravados'], ['2026-08', '2026-09'])  # 30 dias: todos
        (m.HISTORICO / '2026-08.json.gz').unlink()                                                # saiu da janela
        self.assertEqual(m.publicar(loja, date(2027, 1, 1))['gravados'], ['2026-08'])
        self.assertFalse((m.SAIDA / '2026-08.json.gz').exists())

    def test_fila_refaz_ativos_antes_dos_vazios(self):
        loja = m.Loja(self.tmp / 'vazia')
        loja.pdms = [1, 2, 3, 4]
        loja.janela = 'J'
        loja.consultas = {'1': ['2026-12-01', 0, 'J'], '2': ['2026-12-01', 5, 'J'], '3': ['2026-12-16', 5, 'J']}
        self.assertEqual(m.fila(loja, date(2026, 12, 17)), [4, 2])
        self.assertEqual(m.fila(loja, date(2027, 2, 1)), [4, 2, 3, 1])


    def test_janela_nova_reconsulta_tudo_e_nao_publica_meses_pela_metade(self):
        loja = m.Loja(self.tmp / 'janela')
        r = m.rodar(5, date(2026, 12, 17), lambda u: {'resultado': [], 'totalRegistros': 0, 'paginasRestantes': 0} if 'codigo=30' in u else self.baixar(u), loja)
        self.assertTrue(r['completa'])
        # Consultas da versão anterior (sem janela gravada) também voltam para a fila.
        loja.consultas['10'] = loja.consultas['10'][:2]
        self.assertEqual(m.fila(loja, date(2026, 12, 18)), [10])
        # O panorama ganha meses mais antigos: a janela muda e todas as consultas voltam para a fila.
        (m.HISTORICO / '2025-01.json.gz').write_bytes(gzip.compress(b'{}'))
        loja.janela = m.janela(date(2026, 12, 18))[2]
        self.assertEqual(loja.janela, '2024-07-01')
        self.assertFalse(loja.completa())
        self.assertEqual(m.fila(loja, date(2026, 12, 18)), [10, 20, 30])
        r = m.publicar(loja, date(2026, 12, 18))
        self.assertEqual((r['consultados'], r['completa'], r['gravados']), (0, False, []))
        # Já a janela que encolhe (o mês mais antigo sai) não reconsulta nada.
        loja.janela = '2024-07-01'
        for p in (10, 20, 30):
            loja.guardar_pdm(p, [], '2026-12-18')
        (m.HISTORICO / '2025-01.json.gz').unlink()
        self.assertEqual(m.publicar(loja, date(2026, 12, 19))['completa'], True)
        self.assertEqual(m.fila(loja, date(2026, 12, 19)), [])


if __name__ == '__main__':
    unittest.main()
