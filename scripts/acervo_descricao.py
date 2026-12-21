"""Estágio local de homologações SEGES, sem dependências ou rede.

Python 3.11+ com SQLite FTS5. O arquivo SQLite deriva apenas campos permitidos.
A conferência de cobertura entre fontes não é responsabilidade deste script.
"""
import argparse
import calendar
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
import unicodedata
import zipfile
from collections import Counter
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

UFS = set("AC AL AP AM BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split())
CONTROL = re.compile(r"([0-9]{14})-1-([0-9]{1,9})/([0-9]{4})")
DECIMAL = re.compile(r"[0-9]{1,18}(?:\.[0-9]{1,8})?")
STAMP = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?")
SENSITIVE = re.compile(
    r"(?i)(?:\bc\.?\s*p\.?\s*f\b|\bc\.?\s*n\.?\s*p\.?\s*j\b|"
    r"\be[ -]?mail\b|[^\s@]+@[^\s@]+|\b(?:telefone|whatsapp|celular|contato)\b|"
    r"\d(?:[\s./()+-]*\d){7,})"
)

COMPRA = (
    "numero_controle_PNCP", "id_compra", "data_publicacao_pncp", "srp", "contratacao_excluida",
)
ITEM = (
    "numero_controle_PNCP_compra", "ID_contratacao_PNCP", "numero_item_pncp",
    "id_compra", "id_compra_item", "data_atualizacao_pncp", "data_inclusao_pncp",
    "descricao_resumida", "unidade_medida",
)
RESULTADO = (
    "numero_controle_PNCP_compra", "id_contratacao_pncp", "numero_item_pncp", "sequencial_resultado",
    "id_compra", "id_compra_item", "data_atualizacao_pncp", "data_inclusao_pncp",
    "data_resultado_pncp", "data_cancelamento_pncp", "situacao_compra_item_resultado_id",
    "unidade_orgao_uf_sigla", "ordem_classificacao_srp", "indicador_subcontratacao",
    "moeda_estrangeira_id", "quantidade_homologada", "valor_unitario_homologado", "valor_total_homologado",
)
SCHEMA = """
CREATE TABLE IF NOT EXISTS lote (
    id INTEGER PRIMARY KEY, mes TEXT NOT NULL, hashes TEXT NOT NULL,
    UNIQUE (mes, hashes), UNIQUE (mes, id)
) STRICT;
CREATE TABLE IF NOT EXISTS ativo (
    mes TEXT PRIMARY KEY, lote INTEGER NOT NULL,
    FOREIGN KEY (mes, lote) REFERENCES lote(mes, id)
) STRICT;
CREATE TABLE IF NOT EXISTS resultado (
    id INTEGER PRIMARY KEY, lote INTEGER NOT NULL REFERENCES lote(id),
    controle TEXT NOT NULL, item INTEGER NOT NULL, sequencia INTEGER NOT NULL,
    codigo_compra TEXT NOT NULL, codigo_compra_item TEXT NOT NULL,
    homologacao TEXT NOT NULL, publicacao TEXT, uf TEXT NOT NULL,
    descricao TEXT NOT NULL, unidade TEXT NOT NULL,
    quantidade TEXT NOT NULL, preco_unitario TEXT NOT NULL, total TEXT NOT NULL,
    UNIQUE (lote, controle, item, sequencia)
) STRICT;
CREATE INDEX IF NOT EXISTS resultado_recorte ON resultado(lote, uf, unidade, homologacao);
CREATE VIRTUAL TABLE IF NOT EXISTS descricao_fts USING fts5(
    descricao, content='resultado', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS indexar_resultado AFTER INSERT ON resultado BEGIN
    INSERT INTO descricao_fts(rowid, descricao) VALUES (new.id, new.descricao);
END;
"""


def banco(caminho, leitura=False):
    if caminho == ":memory:":
        if leitura:
            raise ValueError("Consulta CLI exige arquivo local.")
        conn = sqlite3.connect(caminho)
    else:
        p = Path(caminho).absolute()
        if p.is_symlink():
            raise ValueError("Use arquivo privado, não link simbólico.")
        if not leitura:
            try:
                fd = os.open(p, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            except FileExistsError:
                pass
            else:
                os.close(fd)
        if not p.is_file() or p.stat().st_mode & 0o077:
            raise ValueError("Use banco local com permissões 0600.")
        conn = sqlite3.connect(p.as_uri() + ("?mode=ro" if leitura else "?mode=rw"), uri=True)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    if not leitura:
        conn.executescript(SCHEMA)
    return conn


def _mes(mes):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}", mes):
        raise ValueError("Mês deve ser AAAA-MM.")
    d = date.fromisoformat(mes + "-01")
    return d.isoformat(), d.replace(day=calendar.monthrange(d.year, d.month)[1]).isoformat()


def _data(v):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", v) and not STAMP.fullmatch(v):
        raise ValueError("Data da fonte inválida.")
    return date.fromisoformat(v[:10]).isoformat()


def _identidade(*valores):
    chaves = set()
    for v in valores:
        if not v:
            continue
        m = CONTROL.fullmatch(v)
        if not m or int(m[2]) == 0:
            return None
        chaves.add(f"{m[1]}-1-{int(m[2]):06}/{m[3]}")
    return next(iter(chaves)) if len(chaves) == 1 else None


def _numero(v):
    return int(v) if re.fullmatch(r"[0-9]{1,9}", v) and int(v) > 0 else None


def _zip(path, hash_esperado, campos):
    if not re.fullmatch(r"[0-9a-f]{64}", hash_esperado):
        raise ValueError("Informe SHA-256 esperado em hexadecimal.")
    with Path(path).open("rb") as arq:
        if hashlib.file_digest(arq, "sha256").hexdigest() != hash_esperado:
            raise ValueError("SHA-256 do ZIP não confere.")
        arq.seek(0)
        with zipfile.ZipFile(arq) as z:
            membros = [m for m in z.infolist() if not m.is_dir()]
            if len(membros) != 1 or membros[0].file_size > 400_000_000:
                raise ValueError("Formato ou tamanho de ZIP inesperado.")
            with io.TextIOWrapper(z.open(membros[0]), encoding="utf-8-sig", newline="") as arquivo:
                reader = csv.DictReader(arquivo, delimiter=";")
                cols = reader.fieldnames or []
                if len(cols) != len(set(cols)) or not set(campos).issubset(cols):
                    raise ValueError("Colunas do CSV incompatíveis.")
                for n, r in enumerate(reader, start=1):
                    if n > 500_000 or None in r or any(r[k] is None for k in campos):
                        raise ValueError("CSV incompatível ou acima do limite de estágio.")
                    yield {k: r[k].strip() for k in campos}


def _revisao(dest, chave, r, payload, invalidas):
    stamp = r["data_atualizacao_pncp"] or r["data_inclusao_pncp"]
    try:
        if not STAMP.fullmatch(stamp):
            raise ValueError()
        stamp = datetime.fromisoformat(stamp)
    except ValueError:
        invalidas.add(chave)
        return
    anterior = dest.get(chave)
    if anterior is None or stamp > anterior[0]:
        dest[chave] = (stamp, payload, False)
    elif stamp == anterior[0] and payload != anterior[1]:
        dest[chave] = (stamp, anterior[1], True)


def _texto(seguro):
    limpo = " ".join(unicodedata.normalize("NFKC", seguro).split())
    # Não importa descrição detalhada, nomes ou documentos dos fornecedores. Recusa a linha
    # quando a descrição/unidade apresenta um identificador longo ou indicativo de contato.
    return limpo if limpo and not SENSITIVE.search(limpo) else None


def _quantia(s):
    return Decimal(s) if DECIMAL.fullmatch(s) else None


def _extrair(mes, fontes):
    de, ate = _mes(mes)
    compras, itens, resultados = {}, {}, {}
    item_invalido, resultado_invalido = set(), set()
    descartes = Counter()
    for r in _zip(*fontes["compra"], COMPRA):
        k = _identidade(r["numero_controle_PNCP"])
        if k is None:
            continue
        dados = tuple(r[c] for c in COMPRA[1:])
        compras[k] = dados if k not in compras or compras[k] == dados else None
    for r in _zip(*fontes["item"], ITEM):
        k = _identidade(r[ITEM[0]], r[ITEM[1]])
        num = _numero(r["numero_item_pncp"])
        if k and num:
            dados = (r["id_compra"], r["id_compra_item"], _texto(r["descricao_resumida"]), _texto(r["unidade_medida"]))
            _revisao(itens, (k, num), r, dados, item_invalido)
    for r in _zip(*fontes["resultado"], RESULTADO):
        k = _identidade(r[RESULTADO[0]], r[RESULTADO[1]])
        no, seq = _numero(r["numero_item_pncp"]), _numero(r["sequencial_resultado"])
        if k and no and seq:
            campos = RESULTADO[4:6] + RESULTADO[8:]
            _revisao(resultados, (k, no, seq), r, tuple(r[c] for c in campos), resultado_invalido)
    for chave, (_, campos, conflito) in resultados.items():
        k, no, seq = chave
        id_compra, id_item, d, cancel, situacao, uf, rank, sub, moeda, q, p, v = campos
        try:
            d = _data(d)
        except ValueError:
            descartes["data_invalida"] += 1
            continue
        if not de <= d <= ate:
            continue
        if conflito or chave in resultado_invalido:
            descartes["revisao_ambigua"] += 1
            continue
        if cancel or situacao != "1" or sub.lower() != "false" or moeda or uf not in UFS:
            descartes["resultado_nao_elegivel"] += 1
            continue
        compra = compras.get(k)
        item = itens.get(chave[:2])
        if (
            not compra or compra[3].lower() != "false" or not item or item[2] or chave[:2] in item_invalido
            or not re.fullmatch(r"[0-9]{17}", id_compra) or not re.fullmatch(r"[0-9]{22}", id_item)
            or not id_item.startswith(id_compra) or compra[0] != id_compra or item[1][:2] != (id_compra, id_item)
        ):
            descartes["join_invalido"] += 1
            continue
        if not (_numero(rank) == 1 or (not rank and compra[2].lower() == "false")):
            descartes["ordem_nao_confirmada"] += 1
            continue
        desc, unidade = item[1][2:]
        if not desc or not unidade or len(desc) > 500 or len(unidade) > 100:
            descartes["texto_nao_admitido"] += 1
            continue
        qtd, preco, total = map(_quantia, (q, p, v))
        if any(x is None or x <= 0 for x in (qtd, preco, total)) or preco >= Decimal("1000000000"):
            descartes["valor_nao_confirmado"] += 1
            continue
        try:
            publicacao = _data(compra[1]) if compra[1] else None
        except ValueError:
            publicacao = None
        yield (k, no, seq, id_compra, id_item, d, publicacao, uf, desc, unidade, q, p, v), descartes


def importar(conn, mes, fontes):
    if set(fontes) != {"compra", "item", "resultado"}:
        raise ValueError("São necessários os três ZIPs oficiais.")
    hashes = {tipo: fonte[1] for tipo, fonte in fontes.items()}
    if len(set(hashes.values())) != 3:
        raise ValueError("Arquivos oficiais devem ser distintos.")
    conn.execute("BEGIN IMMEDIATE")
    try:
        lote = conn.execute("INSERT INTO lote(mes, hashes) VALUES (?, ?)", (mes, json.dumps(hashes, sort_keys=True))).lastrowid
        n, rejeitados = 0, Counter()
        for linha, rejeitados in _extrair(mes, fontes):
            conn.execute(
                "INSERT INTO resultado(lote,controle,item,sequencia,codigo_compra,codigo_compra_item,homologacao,publicacao,uf,descricao,unidade,quantidade,preco_unitario,total)"
                " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (lote, *linha),
            )
            n += 1
        if not n:
            raise ValueError("Nenhum registro apto; lote não criado.")
        conn.commit()
        return {"lote": lote, "mes": mes, "importados": n, "descartes": dict(rejeitados), "ativo": False}
    except BaseException:
        conn.rollback()
        raise


def ativar(conn, mes, lote):
    _mes(mes)
    conn.execute("BEGIN IMMEDIATE")
    try:
        if not conn.execute("SELECT 1 FROM lote WHERE mes=? AND id=?", (mes, lote)).fetchone():
            raise ValueError("Este lote não corresponde ao mês.")
        perda = conn.execute(
            """SELECT 1 FROM resultado velho JOIN ativo a ON a.lote=velho.lote WHERE a.mes=?
            AND NOT EXISTS (SELECT 1 FROM resultado novo WHERE novo.lote=? AND
              (novo.controle,novo.item,novo.sequencia)=(velho.controle,velho.item,velho.sequencia)) LIMIT 1""",
            (mes, lote),
        ).fetchone()
        if perda:
            raise ValueError("O lote perde chaves já pesquisáveis; revise antes de ativar.")
        duplicado = conn.execute(
            """SELECT 1 FROM resultado novo JOIN resultado anterior
               ON (novo.controle,novo.item,novo.sequencia)=(anterior.controle,anterior.item,anterior.sequencia)
               JOIN ativo a ON a.lote=anterior.lote WHERE novo.lote=? AND a.mes<>? LIMIT 1""",
            (lote, mes),
        ).fetchone()
        if duplicado:
            raise ValueError("Uma chave já está ativa em outro mês; revise a mudança de data.")
        conn.execute(
            """INSERT INTO ativo(mes,lote) VALUES(?,?)
            ON CONFLICT(mes) DO UPDATE SET lote=excluded.lote""", (mes, lote),
        )
        conn.commit()
    except BaseException:
        conn.rollback()
        raise


def consultar(conn, texto, de, ate, uf, unidade=None, limite=50):
    if uf not in UFS or not (0 < limite <= 100) or not (
        _data(de) == de and _data(ate) == ate and de <= ate
    ):
        raise ValueError("Filtros inválidos.")
    normal = "".join(c for c in unicodedata.normalize("NFKD", texto[:120].casefold()) if not unicodedata.combining(c))
    tokens = re.findall(r"[a-z0-9]+", normal)[:8]
    if not tokens:
        raise ValueError("Informe a descrição.")
    busca = " AND ".join(f'"{t}"' for t in tokens)
    return [dict(r) for r in conn.execute(
        """SELECT r.controle,r.item,r.sequencia,r.codigo_compra,r.codigo_compra_item,
          r.homologacao,r.publicacao,r.uf,r.descricao,r.unidade,r.quantidade,r.preco_unitario,r.total
        FROM descricao_fts JOIN resultado r ON r.id=descricao_fts.rowid JOIN ativo a ON a.lote=r.lote
        WHERE descricao_fts MATCH ? AND r.uf=? AND r.homologacao BETWEEN ? AND ?
          AND (? IS NULL OR r.unidade=?)
        ORDER BY r.homologacao DESC,r.controle,r.item,r.sequencia LIMIT ?""",
        (busca, uf, de, ate, unidade, unidade, limite),
    )]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--banco", required=True)
    sub = p.add_subparsers(dest="acao", required=True)
    imp = sub.add_parser("importar")
    imp.add_argument("--mes", required=True)
    for nome in ("compra", "item", "resultado"):
        imp.add_argument("--" + nome, nargs=2, metavar=("ZIP", "SHA256"), required=True)
    ac = sub.add_parser("ativar")
    ac.add_argument("--mes", required=True)
    ac.add_argument("--lote", required=True, type=int)
    co = sub.add_parser("consultar")
    co.add_argument("--texto", required=True)
    co.add_argument("--de", required=True)
    co.add_argument("--ate", required=True)
    co.add_argument("--uf", required=True)
    co.add_argument("--unidade")
    co.add_argument("--limite", type=int, default=50)
    a = p.parse_args()
    conn = None
    try:
        conn = banco(a.banco, leitura=a.acao == "consultar")
        if a.acao == "importar":
            out = importar(conn, a.mes, {nome: getattr(a, nome) for nome in ("compra", "item", "resultado")})
        elif a.acao == "ativar":
            ativar(conn, a.mes, a.lote)
            out = {"lote": a.lote, "mes": a.mes, "ativo": True}
        else:
            out = {"data_base": "homologacao", "cobertura": "somente lotes locais ativos", "resultados": consultar(conn, a.texto, a.de, a.ate, a.uf, a.unidade, a.limite)}
        print(json.dumps(out, ensure_ascii=False, indent=2))
    except (OSError, ValueError, sqlite3.DatabaseError, zipfile.BadZipFile, csv.Error) as e:
        if type(e) is ValueError:
            p.exit(2, str(e) + "\n")
        p.exit(2, "Não foi possível concluir a operação no estágio local.\n")
    finally:
        if conn is not None:
            conn.close()


if __name__ == "__main__":
    main()
