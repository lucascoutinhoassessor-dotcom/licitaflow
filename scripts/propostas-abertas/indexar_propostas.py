#!/usr/bin/env python3
"""Piloto local: consulta CNPJ no CSV oficial, sem login, rede ou escrita em produção."""
import argparse
import csv
import io
import json
import re
import sqlite3
import zipfile
from pathlib import Path

CAMPOS = {'id', 'id_compra', 'numero_controle_pncp', 'numero_item',
          'identificacao_participante', 'classificacao', 'situacao_proposta'}
SCHEMA = """
CREATE TABLE IF NOT EXISTS lote(mes TEXT PRIMARY KEY, total INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS proposta(
  mes TEXT NOT NULL, proposta TEXT NOT NULL, cnpj TEXT NOT NULL,
  compra TEXT NOT NULL, controle TEXT, item TEXT, classificacao INTEGER,
  situacao TEXT, PRIMARY KEY(mes, proposta)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS proposta_por_cnpj ON proposta(cnpj, mes);
"""

def indexar(db, arquivo, mes):
    if not re.fullmatch(r'20[0-9]{2}-(0[1-9]|1[0-2])', mes):
        raise ValueError('Use o formato AAAA-MM para o mês oficial.')
    nome = f'propostas-{mes}.csv'
    with zipfile.ZipFile(arquivo) as zip:
        info = zip.getinfo(nome)
        if info.file_size > 1024**3:
            raise ValueError('Arquivo grande demais para este piloto.')
        with io.TextIOWrapper(zip.open(info), encoding='utf-8-sig', newline='') as f:
            leitor = csv.DictReader(f, delimiter=';')
            if not CAMPOS.issubset(leitor.fieldnames or []):
                raise ValueError('Colunas oficiais esperadas não foram encontradas.')
            with db:
                db.execute('DELETE FROM proposta WHERE mes=?', (mes,))
                total, cpf, incompletas = 0, 0, 0
                lote = []
                for row in leitor:
                    cnpj = re.sub(r'\D', '', row['identificacao_participante'] or '')
                    if len(cnpj) != 14:
                        cpf += 1
                        continue
                    compra = (row['id_compra'] or '').strip()
                    id_proposta = (row['id'] or '').strip()
                    if not compra.isdecimal() or not id_proposta:
                        incompletas += 1
                        continue
                    p = (row['classificacao'] or '').strip()
                    lote.append((mes, id_proposta, cnpj, compra,
                                 row['numero_controle_pncp'] or None, row['numero_item'] or None,
                                 int(p) if p.isdecimal() else None, row['situacao_proposta'] or None))
                    if len(lote) >= 5000:
                        db.executemany('INSERT OR REPLACE INTO proposta VALUES (?,?,?,?,?,?,?,?)', lote)
                        total += len(lote)
                        lote.clear()
                db.executemany('INSERT OR REPLACE INTO proposta VALUES (?,?,?,?,?,?,?,?)', lote)
                total += len(lote)
                db.execute('INSERT OR REPLACE INTO lote VALUES (?, ?)', (mes, total))
                return {'mes': mes, 'linhas_cnpj': total, 'ids_nao_empresariais_ignorados': cpf,
                        'linhas_incompletas': incompletas}

def consultar(db, cnpj):
    cnpj = re.sub(r'\D', '', cnpj)
    if not re.fullmatch(r'\d{14}', cnpj):
        raise ValueError('Informe um CNPJ com 14 dígitos.')
    metas = db.execute('SELECT mes FROM lote ORDER BY mes').fetchall()
    total, compras, outras = db.execute("""
      SELECT count(*), count(DISTINCT compra),
             count(DISTINCT CASE WHEN classificacao>1 THEN compra END)
      FROM proposta WHERE cnpj=?
    """, (cnpj,)).fetchone()
    amostra = db.execute("""
      SELECT compra, max(controle), count(*)
      FROM proposta WHERE cnpj=? GROUP BY compra ORDER BY max(mes) DESC, compra LIMIT 5
    """, (cnpj,)).fetchall()
    return {'meses_indexados': [m[0] for m in metas], 'propostas': total, 'compras': compras,
            'compras_com_colocacao_acima_de_1_em_algum_item': outras,
            'amostra': [{'id_compra': c, 'controle_pncp': p, 'registros': n} for c,p,n in amostra],
            'origem': 'Compras.gov.br: CSV de propostas; não informa motivo ou garante toda a disputa.'}

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--db', type=Path, required=True, help='arquivo SQLite local')
    sc = p.add_subparsers(dest='acao', required=True)
    i = sc.add_parser('indexar')
    i.add_argument('arquivo', type=Path)
    i.add_argument('mes')
    c = sc.add_parser('consultar')
    c.add_argument('cnpj')
    a = p.parse_args()
    with sqlite3.connect(a.db) as db:
        db.executescript(SCHEMA)
        resultado = indexar(db,a.arquivo,a.mes) if a.acao=='indexar' else consultar(db,a.cnpj)
        print(json.dumps(resultado, ensure_ascii=False, indent=2))
if __name__ == '__main__':
    main()
