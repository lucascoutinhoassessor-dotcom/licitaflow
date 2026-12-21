import json
import tempfile
import unittest
from pathlib import Path

from consultar_snapshot import carregar, buscar, comparar, validar


def item(codigo='1', valor='10.00', tipo='composicao', descricao='Locação de máquina'):
    return dict(tipo=tipo,codigo=codigo,descricao=descricao,unidade='h',grupo='Equipamentos',custo_serie_decimal=valor,
                situacao='indisponivel' if valor is None else 'disponivel')


def snapshot(*itens,mes='2026-10',uf='RJ',regime='com_desoneracao'):
    return dict(schema=2,estado='candidato_revisao',meta=dict(fonte='SINAPI',uf=uf,regime=regime,competencia=mes,
                revisao='sintetico',url='https://www.caixa.gov.br/teste'),itens=list(itens))


class Consulta(unittest.TestCase):
    def test_busca_codigo_tipo_descricao_unidade_e_paginacao(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d)/'snapshot.json'
            f.write_text(json.dumps(snapshot(item(),item(tipo='insumo'),item('2',None))),encoding='utf-8')
            s = carregar(f)
            self.assertEqual(buscar(s,codigo='1',tipo='insumo')['total'],1)
            l = buscar(s,texto='locacao maquina',unidade='h',categoria='equip',pagina=2,tamanho=1)
            self.assertEqual((l['total'],l['itens'][0]['codigo'],l['itens'][0]['custo_serie_decimal']),(3,'2',None))
            self.assertEqual((l['uf'],l['competencia'],l['regime'],l['estado_lote']),('RJ','2026-10','com_desoneracao','candidato_revisao'))
            self.assertEqual(len(l['sha256_snapshot']),64)

    def test_comparacao_decimal_precisa_estado_ausente_e_novo(self):
        a = validar(snapshot(item(),item('2'),item('3',None),item('4','10.00')),'a')
        b = validar(snapshot(item(valor='10.01'),item('3'),item('4','10'),item('5'),mes='2026-11'),'b')
        r = comparar(a,b)
        self.assertEqual(r['novos'],[{'tipo':'composicao','codigo':'5'}])
        self.assertEqual(r['ausentes_na_nova_edicao'],[{'tipo':'composicao','codigo':'2'}])
        self.assertEqual([x['codigo'] for x in r['alterados']],['1','3'])
        self.assertEqual(r['alterados'][0]['mudancas']['preco']['diferenca'],'0.01')
        self.assertIsNone(r['alterados'][1]['mudancas']['preco']['diferenca'])

    def test_falha_fechada_para_comparacoes_incompativeis_e_codigos_duplicados(self):
        a = validar(snapshot(item()),'a')
        for b in [snapshot(item(),uf='SP'),snapshot(item(),regime='sem_desoneracao'),{**snapshot(item()),'estado':'fixture'}]:
            with self.assertRaises(ValueError):
                comparar(a,validar(b,'b'))
        with self.assertRaises(ValueError):
            validar(snapshot(item(),item()),'a')
        with self.assertRaises(ValueError):
            buscar(a,pagina=0)


if __name__ == '__main__':
    unittest.main()
