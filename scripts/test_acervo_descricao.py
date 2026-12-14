"""Fixtures sintéticas. Rode: python3 -m unittest discover -s scripts -p 'test_acervo_descricao.py'."""
import csv
import hashlib
import io
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path

from acervo_descricao import COMPRA, ITEM, RESULTADO, ativar, banco, consultar, importar

CONTROLE = "00000000000000-1-000061/2026"
CURTO = "00000000000000-1-61/2026"
COMPRA_ID = "98052305900062026"
DIA = "2026-08-02"


def registro(n=1, **overrides):
    base = {
        "numero_controle_PNCP_compra": CURTO, "id_contratacao_pncp": CONTROLE,
        "numero_item_pncp": "2", "sequencial_resultado": str(n),
        "id_compra": COMPRA_ID, "id_compra_item": COMPRA_ID + "00002",
        "data_atualizacao_pncp": DIA + "T10:00:00",
        "data_inclusao_pncp": DIA + "T08:00:00",
        "data_resultado_pncp": DIA, "data_cancelamento_pncp": "",
        "situacao_compra_item_resultado_id": "1", "unidade_orgao_uf_sigla": "RJ",
        "ordem_classificacao_srp": "1", "indicador_subcontratacao": "false",
        "moeda_estrangeira_id": "", "quantidade_homologada": "50",
        "valor_unitario_homologado": "1.95", "valor_total_homologado": "97.50",
        "ni_fornecedor": "123.456.789-00",
        "nome_razao_social_fornecedor": "Fornecedor Sintético Não Persistir",
    }
    return base | overrides


class AcervoTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.conn = banco(":memory:")
        self.addCleanup(self.conn.close)
        self.serial = 0

    def zip(self, nomes, regs):
        self.serial += 1
        buf = io.StringIO()
        writer = csv.DictWriter(buf, delimiter=";", fieldnames=nomes)
        writer.writeheader()
        writer.writerows(regs)
        p = Path(self.dir.name, str(self.serial) + ".zip")
        with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("oficial.csv", buf.getvalue().encode("utf-8-sig"))
        return p, hashlib.sha256(p.read_bytes()).hexdigest()

    def fontes(self, resultados=None, descricao="Caneta esferográfica azul", unidade="Unidade", **compra):
        item = {
            "numero_controle_PNCP_compra": CURTO, "ID_contratacao_PNCP": CONTROLE,
            "numero_item_pncp": "2", "id_compra": COMPRA_ID, "id_compra_item": COMPRA_ID + "00002",
            "data_atualizacao_pncp": DIA + "T10:00:00", "data_inclusao_pncp": DIA + "T08:00:00",
            "descricao_resumida": descricao, "unidade_medida": unidade,
        }
        c = dict(
            numero_controle_PNCP=CONTROLE, id_compra=COMPRA_ID,
            data_publicacao_pncp="2026-07-31", srp="false", contratacao_excluida="false",
        ) | compra
        return {
            "compra": self.zip(COMPRA, [c]), "item": self.zip(ITEM, [item]),
            "resultado": self.zip(RESULTADO + ("ni_fornecedor", "nome_razao_social_fornecedor"), resultados or [registro()]),
        }

    def busca(self, termo="CANETA esferografica", de=DIA, ate=DIA, uf="RJ", un=None):
        return consultar(self.conn, termo, de, ate, uf, un)

    def test_pesquisa_sem_codigo_de_catalogo_e_dados_estritos(self):
        f = self.fontes([registro(), registro(2, valor_unitario_homologado="1.98")])
        lote = importar(self.conn, "2026-08", f)
        self.assertEqual(lote["importados"], 2)
        self.assertEqual(self.busca(), [])
        ativar(self.conn, "2026-08", lote["lote"])
        result = self.busca()
        self.assertEqual([r["sequencia"] for r in result], [1, 2])
        self.assertEqual(result[0]["controle"], CONTROLE)
        self.assertEqual(result[0]["codigo_compra"], COMPRA_ID)
        self.assertEqual(result[0]["publicacao"], "2026-07-31")
        self.assertEqual(result[0]["homologacao"], DIA)
        self.assertEqual(result[0]["quantidade"], "50")
        self.assertEqual(result[0]["preco_unitario"], "1.95")
        self.assertFalse(self.busca(de="2026-07-31", ate="2026-07-31"))
        self.assertFalse(self.busca(uf="SP"))
        self.assertFalse(self.busca(un="Caixa"))
        self.assertEqual(result, self.busca(un="Unidade"))
        dump = "\n".join(self.conn.iterdump())
        self.assertNotIn("123.456.789", dump)
        self.assertNotIn("Fornecedor Sintético", dump)

    def test_conflito_de_revisao_quarentena_e_identicas_nao_duplicam(self):
        f = self.fontes([registro(), registro(), registro(2), registro(2, valor_unitario_homologado="1.98")])
        out = importar(self.conn, "2026-08", f)
        self.assertEqual(out["importados"], 1)
        self.assertEqual(out["descartes"]["revisao_ambigua"], 1)

    def test_ativacao_atomica_preserva_lote_e_recusa_perda(self):
        a = importar(self.conn, "2026-08", self.fontes([registro(), registro(2)]))["lote"]
        ativar(self.conn, "2026-08", a)
        b = importar(self.conn, "2026-08", self.fontes())["lote"]
        with self.assertRaisesRegex(ValueError, "perde chaves"):
            ativar(self.conn, "2026-08", b)
        self.assertEqual(len(self.busca()), 2)
        # Um lote novo que contém as chaves anteriores pode ser ativado; ambos persistem.
        c = importar(self.conn, "2026-08", self.fontes([registro(), registro(2), registro(3)]))["lote"]
        ativar(self.conn, "2026-08", c)
        self.assertEqual(len(self.busca()), 3)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM resultado WHERE lote=?", (a,)).fetchone()[0], 2)

    def test_rejeita_mes_duplicado_por_identidade_ou_hash(self):
        f = self.fontes()
        a = importar(self.conn, "2026-08", f)["lote"]
        ativar(self.conn, "2026-08", a)
        with self.assertRaises(sqlite3.IntegrityError):
            importar(self.conn, "2026-08", f)
        r = registro(data_resultado_pncp="2026-09-03")
        b = importar(self.conn, "2026-09", self.fontes([r]))["lote"]
        with self.assertRaisesRegex(ValueError, "outro mês"):
            ativar(self.conn, "2026-09", b)
        self.assertEqual(len(self.busca()), 1)

    def test_descartes_privados_falham_sem_lote_parcial(self):
        for descricao in ("Caneta / CPF 123.456.789-00", "Caneta cód.12345678900", "Caneta x@y.example"):
            with self.assertRaisesRegex(ValueError, "Nenhum registro"):
                importar(self.conn, "2026-08", self.fontes(descricao=descricao))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM lote").fetchone()[0], 0)

    def test_hash_incorreto_e_join_diferente_falham(self):
        fs = self.fontes()
        fs["resultado"] = (fs["resultado"][0], "0"*64)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            importar(self.conn, "2026-08", fs)
        fs = self.fontes([registro(id_compra_item=COMPRA_ID+"00003")])
        with self.assertRaisesRegex(ValueError, "Nenhum registro"):
            importar(self.conn, "2026-08", fs)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM lote").fetchone()[0], 0)

    def test_termos_fts_nao_viram_operadores(self):
        n = importar(self.conn, "2026-08", self.fontes())["lote"]
        ativar(self.conn, "2026-08", n)
        self.assertEqual(self.busca('caneta OR inexistente *'), [])


if __name__ == "__main__":
    unittest.main()
