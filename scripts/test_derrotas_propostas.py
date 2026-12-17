"""Testes da carga de vitórias e derrotas (sem rede). Uso: python3 scripts/test_derrotas_propostas.py"""
import gzip, hashlib, io, json, sys, tempfile, unittest, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import derrotas_propostas as d

CAB = ['numero_uasg', 'id_compra', 'id_compra_item', 'numero_controle_pncp', 'codigo_modalidade', 'numero_compra', 'ano_compra', 'objeto',
       'numero_item', 'descricao', 'sigla_unidade_fornecimento', 'quantidade_solicitada', 'identificacao_participante', 'nome_participante',
       'porte_empresa_participante', 'uf', 'municipio', 'valor_proposta_calculado', 'valor_lance_calculado', 'valor_negociado_julgamento_calculado',
       'id', 'origem_melhor_valor', 'situacao_proposta', 'situacao_item', 'homologado', 'classificacao', 'data_hora_inclusao', 'data_hora_alteracao',
       'data_hora_alteracao_homologacao']
A, B, C, E = '11222333000181', '44555666000192', '77888999000103', '12345678000195'
CPF = '12345678909'


def linha(item, ident, nome, cls, lance, neg='', prop='', qtd='10', dia='2025-06-10 10:00:00', desc='Caneta azul'):
    v = dict(numero_uasg='160001', id_compra='1', id_compra_item=item, numero_controle_pncp='00394700000108-1-000447/2025', codigo_modalidade='5',
             numero_compra='447', ano_compra='2025', objeto='x', numero_item=item[-1], descricao=desc, sigla_unidade_fornecimento='UN',
             quantidade_solicitada=qtd, identificacao_participante=ident, nome_participante=nome, porte_empresa_participante='', uf='SP',
             municipio='', valor_proposta_calculado=prop or lance, valor_lance_calculado=lance, valor_negociado_julgamento_calculado=neg, id='1',
             origem_melhor_valor='L', situacao_proposta='', situacao_item='1', homologado='S', classificacao=cls, data_hora_inclusao=dia,
             data_hora_alteracao=dia, data_hora_alteracao_homologacao=dia)
    return ';'.join(f'"{v[k]}"' for k in CAB)


def zipar(pasta: Path, mes: str, linhas: list[str]) -> Path:
    f = pasta / f'propostas-{mes}.csv.zip'
    texto = '﻿' + ';'.join(f'"{k}"' for k in CAB) + '\n' + '\n'.join(linhas) + '\n'
    with zipfile.ZipFile(f, 'w') as z:
        z.writestr(f'propostas-{mes}.csv', texto.encode('utf-8'))
    return f


def ler_saida(pasta: Path) -> dict:
    tudo = {}
    for f in pasta.glob('*.json.gz'):
        tudo.update(json.loads(gzip.decompress(f.read_bytes())))
    return tudo


class Montagem(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def montar(self, meses: dict[str, list[str]]):
        arqs = [zipar(self.tmp, m, l) for m, l in meses.items()]
        man = d.main(['montar', str(self.tmp / 'saida'), '--arquivos', *map(str, arqs)])
        return man, ler_saida(self.tmp / 'saida')

    def test_vitorias_derrotas_e_vencedor(self):
        man, e = self.montar({'2025-06': [
            linha('i1', A, 'Empresa A', '1', '5.00', neg='4.50'),
            linha('i1', B, 'Empresa B', '2', '5.10'),
            linha('i1', C, 'Empresa C', '', '3.00'),               # sem classificação (desclassificada): derrota posição 0
            linha('i1', CPF, 'Fulano', '3', '6.00'),               # pessoa física: fora
            linha('i2', B, 'Empresa B', '1', '7.00', qtd='2'),
            linha('i2', A, 'Empresa A', '2', '8.00', qtd='2'),
            linha('i3', A, 'Empresa A', '', '1.00'),               # item sem vencedor: fora
            linha('i4', CPF, 'Fulano', '1', '2.00'),               # vencedor pessoa física
            linha('i4', C, 'Empresa C', '2', '2.50'),
        ]})
        self.assertEqual(set(e), {A, B, C})
        self.assertNotIn(CPF, json.dumps(e))
        self.assertEqual(e[A]['m'], [['2025-06', 2, 1, 1, 45, 14]])   # venceu i1 por 4,50 x 10; perdeu i2 (vencedor 7 x 2)
        self.assertEqual(e[B]['m'], [['2025-06', 2, 1, 1, 14, 45]])
        self.assertEqual(e[C]['m'], [['2025-06', 2, 0, 2, 0, 65]])
        dc = {x[2]: x for x in e[C]['d']}
        self.assertEqual(dc['1'][7], 0)
        self.assertEqual((dc['1'][8], dc['1'][9], dc['1'][10]), (A, 'Empresa A', 4.5))
        self.assertEqual((dc['4'][8], dc['4'][9]), ('', 'Pessoa física'))
        self.assertEqual(sorted(e[C]['r']), sorted([[A, 'Empresa A', 1, 45], ['', 'Pessoa física', 1, 20]]))
        self.assertEqual(man['total'], {'empresas': 3, 'itens': 6, 'vitorias': 2, 'derrotas': 4})
        self.assertEqual(man['meses'][0]['sem_vencedor'], 1)

    def test_partes_chave_e_manifesto(self):
        man, e = self.montar({'2025-06': [linha('i1', A, 'A', '1', '1'), linha('i1', B, 'B', '2', '2')]})
        saida = self.tmp / 'saida'
        self.assertEqual(len(list(saida.glob('*.json.gz'))), 256)
        k = hashlib.sha256(A.encode()).hexdigest()[:2]
        self.assertIn(A, json.loads(gzip.decompress((saida / f'{k}.json.gz').read_bytes())))
        m = json.loads((saida / 'manifesto.json').read_text())
        self.assertEqual((m['v'], m['partes'], m['de'], m['ate']), (1, 256, '2025-06', '2025-06'))

    def test_derrotas_mais_recentes_e_teto(self):
        linhas = []
        for n in range(20):
            dia = f'2025-06-{n + 1:02d} 10:00:00'
            linhas += [linha(f'x{n:02d}', E, 'E', '1', '1', dia=dia), linha(f'x{n:02d}', A, 'A', '2', '2', dia=dia)]
        linhas += [linha('big1', E, 'E', '1', '1e12', dia='2025-05-01 00:00:00'), linha('big1', A, 'A', '2', '2e12', dia='2025-05-01 00:00:00')]
        _, e = self.montar({'2025-06': linhas})
        dias = [x[0] for x in e[A]['d']]
        self.assertEqual(len(dias), d.MAX_DERROTAS)
        self.assertEqual(dias, sorted(dias, reverse=True))
        self.assertEqual(dias[0], '2025-06-20')
        maio = [m for m in e[A]['m'] if m[0] == '2025-05'][0]
        self.assertEqual(maio[5], 0)  # valor absurdo fica fora da soma

    def test_rivais_so_nos_ultimos_24_meses(self):
        _, e = self.montar({
            '2022-01': [linha('a1', E, 'E', '1', '1', dia='2022-01-05 00:00:00'), linha('a1', A, 'A', '2', '2', dia='2022-01-05 00:00:00')],
            '2025-06': [linha('b1', B, 'B', '1', '1'), linha('b1', A, 'A', '2', '2')],
        })
        self.assertEqual([r[0] for r in e[A]['r']], [B])
        self.assertEqual([m[0] for m in e[A]['m']], ['2022-01', '2025-06'])

    def test_mesma_empresa_duas_linhas_no_item_vencido(self):
        _, e = self.montar({'2025-06': [linha('i1', A, 'A', '1', '1'), linha('i1', A, 'A', '', '1'), linha('i1', B, 'B', '2', '2')]})
        self.assertEqual(e[A]['m'][0][1:4], [1, 1, 0])

    def test_conferencia(self):
        with self.assertRaises(ValueError):
            d.conferir({'meses': [{'mes': '2025-01', 'linhas': 9}], 'total': {'empresas': 5}}, 10)
        with self.assertRaises(ValueError):
            d.conferir({'meses': [{'mes': '2025-01', 'linhas': 0}, {'mes': '2025-02', 'linhas': 9}], 'total': {'empresas': 50}}, 1)
        d.conferir({'meses': [{'mes': '2025-01', 'linhas': 9}, {'mes': '2025-02', 'linhas': 0}], 'total': {'empresas': 50}}, 1)

    def test_baixar_insiste_quando_o_servidor_recusa(self):
        conteudo = (zipar(self.tmp, '2025-06', [linha('i1', A, 'A', '1', '1')])).read_bytes()
        tentativas = []

        class Resposta(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): return False

        def falso(req, timeout=0):
            tentativas.append(req.full_url)
            if len(tentativas) < 3:
                raise ConnectionRefusedError('recusada')
            return Resposta(conteudo)
        original = d.urllib.request.urlopen
        d.urllib.request.urlopen = falso
        try:
            pasta = self.tmp / 'baixados'
            pasta.mkdir()
            self.assertTrue(d.baixar('2025-06', pasta, espera=0).exists())
            self.assertEqual(len(tentativas), 3)
            tentativas.clear()
            with self.assertRaises(RuntimeError):
                d.baixar('2025-06', pasta, tentativas=2, espera=0)
        finally:
            d.urllib.request.urlopen = original

    def test_meses(self):
        self.assertEqual(d.meses_entre('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02'])
        self.assertEqual(d.mes_menos('2026-01', 1), '2025-12')
        self.assertEqual(d.mes_do_arquivo(Path('propostas-2025-06.csv.zip')), '2025-06')
        self.assertEqual(d.url_mes('2025-06'), 'https://repositorio.dados.gov.br/seges/comprasgov/propostas/2025/06/propostas-2025-06.csv.zip')


def com(l: str, **campos) -> str:
    """Troca campos de uma linha pronta (ex.: situacao_proposta='2')."""
    v = l.split(';')
    for k, x in campos.items():
        v[CAB.index(k)] = f'"{x}"'
    return ';'.join(v)


class Ranking(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def montar(self, meses: dict[str, list[str]]) -> dict:
        import sqlite3
        arqs = [zipar(self.tmp, m, l) for m, l in meses.items()]
        man = d.main(['montar', str(self.tmp / 'saida'), '--arquivos', *map(str, arqs), '--ranking', str(self.tmp / 'r.db')])
        self.assertIn('ranking', man)
        db = sqlite3.connect(self.tmp / 'r.db')
        try:
            return {c: (h, json.loads(gzip.decompress(g))) for c, h, g in db.execute('select id_compra, hash, dados from compras')}
        finally:
            db.close()

    def test_ordem_oficial_sem_cpf_e_sem_repetir(self):
        r = self.montar({'2025-06': [
            linha('i1', B, 'Empresa B', '2', '5.10', prop='9.00'),
            linha('i1', A, 'Empresa A', '1', '5.00', neg='4.50'),
            com(linha('i1', C, 'Empresa C', '', '3.00'), situacao_proposta='2'),   # desclassificada: sem posição, vai ao fim
            linha('i1', CPF, 'Fulano', '3', '6.00'),
            linha('i1', B, 'Empresa B', '', '5.50'),                              # mesma empresa de novo: fica a classificada
        ]})
        _, dados = r['1']
        ps = dados['i']['1']
        self.assertEqual([p[2] for p in ps], [1, 2, 3, 0])
        self.assertEqual(ps[0][:5], [A, 'Empresa A', 1, 4.5, 5.0])
        self.assertEqual(ps[1][:5], [B, 'Empresa B', 2, 5.1, 9.0])
        self.assertEqual(ps[2][:2], ['', 'Pessoa física'])                       # CPF nunca é guardado
        self.assertEqual((ps[3][0], ps[3][5]), (C, 2))
        self.assertEqual(dados['h'], '2025-06-10')

    def test_compra_em_dois_meses_e_hash_estavel(self):
        meses = {'2025-06': [linha('i1', A, 'Empresa A', '1', '5.00')],
                 '2025-07': [linha('i2', B, 'Empresa B', '1', '7.00', dia='2025-07-02 09:00:00')]}
        r1 = self.montar(meses)
        self.assertEqual(sorted(r1['1'][1]['i']), ['1', '2'])
        self.assertEqual(r1['1'][1]['h'], '2025-07-02')
        r2 = self.montar(meses)
        self.assertEqual(r1['1'][0], r2['1'][0])                                 # mesmo conteúdo, mesmo hash: não reenvia


if __name__ == '__main__':
    unittest.main(verbosity=1)
