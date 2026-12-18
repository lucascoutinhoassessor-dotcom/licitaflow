"""Ranking de cada item (1º, 2º, 3º colocados...) a partir das propostas oficiais do Compras.gov.

Roda junto da carga das derrotas (scripts/derrotas_propostas.py montar ... --ranking ARQUIVO.db): cada mês baixado é lido
também aqui, e o resultado fica num SQLite local do GitHub Actions. Depois, `derrotas_propostas.py enviar-ranking` manda
para o LicitaForce só as compras que mudaram desde a última carga (o servidor diz quais hashes já tem).

Cada compra vira um JSON compactado (gzip) com:
  {"v": 1, "h": "AAAA-MM-DD" (homologação mais recente), "i": {"<numero_item>": [proposta, ...]}}
  proposta = [cnpj ou "", nome, posicao (0 = sem classificação), valor_final, valor_proposta, situacao, porte, uf]
Pessoa física (CPF) não é guardada: aparece como cnpj "" e nome "Pessoa física", como nas derrotas.
"""
import csv, gzip, hashlib, io, json, sqlite3, zipfile
from collections import defaultdict
from pathlib import Path

PESSOA_FISICA = 'Pessoa física'
MAX_PROPOSTAS_ITEM = 300
COLUNAS = ['id_compra', 'numero_item', 'identificacao_participante', 'nome_participante', 'classificacao',
           'valor_proposta_calculado', 'valor_lance_calculado', 'valor_negociado_julgamento_calculado',
           'situacao_proposta', 'porte_empresa_participante', 'uf', 'data_hora_alteracao_homologacao', 'data_hora_inclusao']


def _numero(v: str) -> float:
    try:
        x = float(v) if v else 0.0
    except ValueError:
        return 0.0
    return x if x == x and 0 <= x < 1e13 else 0.0


def _final(neg: str, lance: str, prop: str) -> float:
    for v in (neg, lance, prop):
        if v:
            return _numero(v)
    return 0.0


def _cnpj(ident: str) -> str:
    d = ''.join(c for c in ident if c.isdigit())
    return d if len(d) == 14 else ''


def _melhor(a: list, b: list) -> list:
    """Duas linhas da mesma empresa no mesmo item: fica a classificada (menor posição); empatando, a de menor valor."""
    pa, pb = a[2] or 10**9, b[2] or 10**9
    if pa != pb:
        return a if pa < pb else b
    return a if (a[3] or 1e30) <= (b[3] or 1e30) else b


def ordenar(propostas: list) -> list:
    """Classificadas pela posição oficial; depois as sem classificação, pelo valor (só para exibir, nunca como posição)."""
    return sorted(propostas, key=lambda p: (0, p[2], 0) if p[2] else (1, 0, p[3] or 1e30))


class Ranking:
    def __init__(self, banco: Path):
        banco.parent.mkdir(parents=True, exist_ok=True)
        if banco.exists():
            banco.unlink()
        self.db = sqlite3.connect(banco)
        self.db.executescript('''
            pragma journal_mode=off; pragma synchronous=off;
            create table parcial(id_compra text, mes text, dados text);
            create table compras(id_compra text primary key, hash text not null, dados blob not null) without rowid;
        ''')
        self.recibo: list[dict] = []

    def ler(self, arquivo: Path, mes: str):
        z = zipfile.ZipFile(arquivo)
        nome = next(n for n in z.namelist() if n.endswith('.csv'))
        r = csv.reader(io.TextIOWrapper(z.open(nome), encoding='utf-8-sig', newline=''), delimiter=';')
        cab = next(r)
        i = {k.strip().strip('"'): n for n, k in enumerate(cab)}
        falta = [k for k in COLUNAS if k not in i]
        if falta:
            raise ValueError(f'colunas ausentes em {arquivo.name}: {falta}')
        c = {k: i[k] for k in COLUNAS}
        compras: dict[str, dict] = defaultdict(lambda: {'h': '', 'i': defaultdict(dict)})
        linhas = 0
        for row in r:
            if len(row) < len(cab):
                continue
            compra, item = row[c['id_compra']], row[c['numero_item']].strip()
            if not compra.isdigit() or not item.isdigit():
                continue
            linhas += 1
            cnpj = _cnpj(row[c['identificacao_participante']])
            cls = row[c['classificacao']].strip()
            sit = row[c['situacao_proposta']].strip()
            p = [cnpj, row[c['nome_participante']].strip()[:80] if cnpj else PESSOA_FISICA, int(cls) if cls.isdigit() else 0,
                 round(_final(row[c['valor_negociado_julgamento_calculado']], row[c['valor_lance_calculado']], row[c['valor_proposta_calculado']]), 4),
                 round(_numero(row[c['valor_proposta_calculado']]), 4), int(sit) if sit.isdigit() else 0,
                 row[c['porte_empresa_participante']].strip()[:2], row[c['uf']].strip()[:2]]
            dados = compras[compra]
            dia = (row[c['data_hora_alteracao_homologacao']] or row[c['data_hora_inclusao']])[:10]
            if dia > dados['h']:
                dados['h'] = dia
            # Pessoa física não tem chave: cada linha conta como uma proposta diferente.
            chave = cnpj or f'pf{len(dados["i"][item])}'
            atual = dados['i'][item].get(chave)
            dados['i'][item][chave] = _melhor(atual, p) if atual else p
        self.db.executemany('insert into parcial values(?,?,?)', (
            (compra, mes, json.dumps({'h': d['h'], 'i': {k: list(v.values()) for k, v in d['i'].items()}}, separators=(',', ':'), ensure_ascii=False))
            for compra, d in compras.items()))
        self.db.commit()
        self.recibo.append({'mes': mes, 'linhas': linhas, 'compras': len(compras)})

    def fechar(self) -> dict:
        """Junta os meses de cada compra (um item pode cair num mês e outro item no seguinte) e grava o JSON final."""
        self.db.execute('create index parcial_compra on parcial(id_compra, mes)')
        total = {'compras': 0, 'itens': 0, 'propostas': 0, 'bytes': 0}
        atual, partes = None, []

        def gravar():
            h, itens = '', {}
            for p in partes:  # meses em ordem: o mais recente prevalece no mesmo item
                h = max(h, p['h'])
                itens.update(p['i'])
            itens = {k: ordenar(v)[:MAX_PROPOSTAS_ITEM] for k, v in sorted(itens.items(), key=lambda kv: int(kv[0]))}
            bruto = json.dumps({'v': 1, 'h': h, 'i': itens}, separators=(',', ':'), ensure_ascii=False).encode()
            gz = gzip.compress(bruto, compresslevel=9, mtime=0)
            self.db.execute('insert into compras values(?,?,?)', (atual, hashlib.sha256(bruto).hexdigest()[:16], gz))
            total['compras'] += 1; total['itens'] += len(itens); total['propostas'] += sum(len(v) for v in itens.values()); total['bytes'] += len(gz)

        for compra, dados in self.db.execute('select id_compra, dados from parcial order by id_compra, mes').fetchall():
            if compra != atual and atual is not None:
                gravar(); partes = []
            atual = compra
            partes.append(json.loads(dados))
        if atual is not None:
            gravar()
        self.db.execute('drop table parcial')
        self.db.commit()
        self.db.execute('vacuum')
        self.db.close()
        return total


def compras(banco: Path, depois: str = '', limite: int = 2000):
    """Lê as compras prontas em ordem (para o envio em lotes)."""
    db = sqlite3.connect(banco)
    try:
        return db.execute('select id_compra, hash, dados from compras where id_compra > ? order by id_compra limit ?', (depois, limite)).fetchall()
    finally:
        db.close()
