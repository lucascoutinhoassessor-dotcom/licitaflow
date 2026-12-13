"""Piloto isolado do acervo de resultados homologados, sem conexão com a produção.

python3 scripts/auditar-acervo-homologadas.py --de 2026-08-01 --ate 2026-08-02
python3 scripts/auditar-acervo-homologadas.py --autoteste

O padrão é banco em memória. --estagio-privado DIR grava um lote SQLite novo\nfora do repositório, apenas após todas as consultas. O terminal não lista linhas.
Não carrega catálogo, marcas, contratos, propostas ou dados de pessoa física.
"""
import argparse
import json
import re
import sqlite3
import os
import stat
import tempfile
from urllib.parse import urlencode
from pathlib import Path
from datetime import date, timedelta
from decimal import Decimal

from mercado_api import API, ativo, baixar_json

CONTROLE = re.compile(r'[A-Z0-9]{12}[0-9]{2}-[0-9]-[0-9]{6}/[0-9]{4}')
PJ = re.compile(r'[A-Z0-9]{12}[0-9]{2}')
DDL = """
CREATE TABLE homologadas(
    compra TEXT NOT NULL, item INTEGER NOT NULL, resultado INTEGER NOT NULL,
    dia TEXT NOT NULL, uf TEXT NOT NULL, orgao TEXT, fornecedor_pj TEXT,
    item_ref TEXT, quantidade TEXT, valor_unitario TEXT, valor_total TEXT NOT NULL,
    PRIMARY KEY (compra, item, resultado)
);
CREATE INDEX homologadas_dia_uf ON homologadas(dia, uf);
CREATE INDEX homologadas_pj_dia ON homologadas(fornecedor_pj, dia)
    WHERE fornecedor_pj IS NOT NULL;
CREATE INDEX homologadas_item_ref ON homologadas(item_ref)
    WHERE item_ref IS NOT NULL;
CREATE TABLE dias_consultados (dia TEXT PRIMARY KEY, bruto INTEGER NOT NULL CHECK(bruto>=0));

"""
UPSERT = """
INSERT INTO homologadas VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(compra, item, resultado) DO UPDATE SET
    dia=excluded.dia, uf=excluded.uf, orgao=excluded.orgao,
    fornecedor_pj=excluded.fornecedor_pj, item_ref=excluded.item_ref,
    quantidade=excluded.quantidade, valor_unitario=excluded.valor_unitario,
    valor_total=excluded.valor_total
"""


def cnpj(valor):
    texto = re.sub(r'[./-]', '', str(valor or '').strip().upper())
    return texto if PJ.fullmatch(texto) else None


def selecionar(dia, linhas):
    versoes = {}
    for r in linhas:
        compra = str(r.get('numeroControlePNCPCompra') or '').upper()
        item, resultado = r.get('numeroItemPncp'), r.get('sequencialResultado')
        if ((r.get('dataResultadoPncp') or '')[:10] != str(dia)
                or not CONTROLE.fullmatch(compra)
                or type(item) is not int or item < 1
                or type(resultado) is not int or resultado < 1):
            continue
        chave = (compra, item, resultado)
        quando = r.get('dataAtualizacaoPncp') or r.get('dataInclusaoPncp') or ''
        if chave not in versoes or quando > versoes[chave][0]:
            versoes[chave] = (quando, r)
    for chave, (_, r) in versoes.items():
        if not ativo(r):
            continue
        valor = Decimal(str(r['valorTotalHomologado']))
        if not valor.is_finite() or valor < 0:
            raise ValueError('Valor oficial inválido; dia não será carregado.')
        pj = cnpj(r.get('niFornecedor')) if r.get('tipoPessoa') == 'PJ' else None
        item_ref = r.get('idCompraItem')
        def decimal_opcional(campo):
            if r.get(campo) is None:
                return None
            num = Decimal(str(r[campo]))
            if not num.is_finite() or num < 0:
                raise ValueError('Valor oficial inválido; dia não será carregado.')
            return format(num, 'f')

        yield (*chave, str(dia), r['unidadeOrgaoUfSigla'],
               cnpj(r.get('orgaoEntidadeCnpj')), pj, str(item_ref) if item_ref else None,
               decimal_opcional('quantidadeHomologada'),
               decimal_opcional('valorUnitarioHomologado'), format(valor, 'f'))


def ler_dia_completo(dia, carregar=baixar_json, tamanho=500):
    """Exige metadados estáveis e resultados distintos antes de aceitar um lote."""
    pagina = 1
    total = None
    linhas, vistos = [], set()
    while True:
        qs = urlencode(dict(pagina=pagina, tamanhoPagina=tamanho,
                            dataResultadoPncpInicial=str(dia), dataResultadoPncpFinal=str(dia)))
        dados = carregar(API+'?'+qs)
        if not isinstance(dados, dict) or not isinstance(dados.get('resultado'), list):
            raise ValueError('Página indisponível ou inválida.')
        declarado, paginas = dados.get('totalRegistros'), dados.get('totalPaginas')
        if type(declarado) is not int or declarado < 0 or type(paginas) is not int:
            raise ValueError('Total ou paginação não informados.')
        esperadas = (declarado+tamanho-1)//tamanho
        if total is not None and declarado != total:
            raise ValueError('Total declarado mudou durante a paginação.')
        if esperadas > 400 or paginas not in ((0,1) if declarado == 0 else (esperadas,)):
            raise ValueError('Metadados incompatíveis.')
        total = declarado
        lote = dados['resultado']
        if (dados.get('paginasRestantes') != max(0, paginas-pagina)
                or len(lote) != min(tamanho, max(0, total-(pagina-1)*tamanho))):
            raise ValueError('Tamanho da página diverge do declarado.')
        for r in lote:
            if not isinstance(r, dict) or str(r.get('dataResultadoPncp') or '')[:10] != str(dia):
                raise ValueError('Resultado fora da data solicitada.')
            chave = (str(r.get('numeroControlePNCPCompra') or '').upper(),
                     r.get('numeroItemPncp'), r.get('sequencialResultado'))
            if (not CONTROLE.fullmatch(chave[0]) or type(chave[1]) is not int
                    or type(chave[2]) is not int or min(chave[1:]) < 1):
                raise ValueError('Resultado sem chave canônica válida.')
            if chave in vistos:
                # Pode haver revisão legítima na fonte. Nesta consulta paginada,
                # porém, não prova que todas as chaves esperadas foram cobertas.
                raise ValueError('Chave canônica repetida; cobertura diária não comprovada.')
            vistos.add(chave)
        linhas.extend(lote)
        if pagina >= paginas:
            return linhas, total
        pagina += 1


def inserir(db, dia, consultar=ler_dia_completo):
    linhas, quantidade = consultar(dia)
    if quantidade != len(linhas):
        raise ValueError('Paginação incompleta; dia não será carregado.')
    novas = list(selecionar(dia, linhas))
    with db:
        db.executemany(UPSERT, novas)
        db.execute('INSERT OR REPLACE INTO dias_consultados VALUES (?,?)',(str(dia),quantidade))
    return quantidade


def resumo(db):
    campos = ('resultados', 'compras', 'orgaos', 'ufs', 'fornecedores_pj', 'com_ref_item')
    grupos = db.execute('''
        SELECT count(*), count(DISTINCT compra), count(DISTINCT orgao),
               count(DISTINCT uf), count(DISTINCT fornecedor_pj), count(item_ref)
        FROM homologadas
    ''').fetchone()
    valor = sum((Decimal(x[0]) for x in db.execute('SELECT valor_total FROM homologadas')), Decimal(0))
    return dict(zip(campos, grupos), valor_homologado=format(valor, 'f'))


def comprovar_indices(db):
    r = db.execute('SELECT compra,item,fornecedor_pj,dia FROM homologadas WHERE fornecedor_pj IS NOT NULL LIMIT 1').fetchone()
    if not r:
        return False
    compra,item,pj,dia = r
    assert db.execute('SELECT count(*) FROM homologadas WHERE compra=? AND item=?',(compra,item)).fetchone()[0] > 0
    assert db.execute('SELECT count(*) FROM homologadas WHERE fornecedor_pj=? AND dia=?',(pj,dia)).fetchone()[0] > 0
    return True


def guardar_estagio(db, diretorio, de, ate):
    """Cria cópia de estágio local com modo restrito, sem sobrescrever lote anterior."""
    diretorio = Path(diretorio).resolve(strict=True)
    workspace = Path(__file__).resolve().parent.parent
    dados = diretorio.stat()
    if (not diretorio.is_dir() or diretorio == workspace or workspace in diretorio.parents
            or dados.st_uid != os.getuid() or stat.S_IMODE(dados.st_mode) != 0o700):
        raise ValueError('Use um diretório dedicado fora do repositório, próprio e com modo 0700.')
    dias_esperados = [(str(de + timedelta(days=n)),) for n in range((ate - de).days+1)]
    if db.execute('SELECT dia FROM dias_consultados ORDER BY dia').fetchall() != dias_esperados:
        raise ValueError('O lote não confirmou todos os dias solicitados; nenhum arquivo foi gravado.')
    destino = diretorio / f'homologadas-{de}-a-{ate}.sqlite3'
    fd, temporario = tempfile.mkstemp(prefix='.homologadas-', dir=diretorio)
    os.close(fd)
    try:
        copia = sqlite3.connect(temporario)
        try:
            db.backup(copia)
            if copia.execute('PRAGMA quick_check').fetchone() != ('ok',):
                raise ValueError('Banco de estágio inconsistente.')
        finally:
            copia.close()
        with open(temporario, 'rb') as f:
            os.fsync(f.fileno())
        # Link é atômico e falha se o nome já existir, sem apagar a versão anterior.
        os.link(temporario, destino, follow_symlinks=False)
    finally:
        os.unlink(temporario)
    return destino.name


def testar(teste_estagio=None):
    db = sqlite3.connect(':memory:')
    db.executescript(DDL)
    dia = date(2026, 8, 1)
    base = dict(numeroControlePNCPCompra='12ABC34501DE35-1-000123/2026', numeroItemPncp=1,
                sequencialResultado=1, dataResultadoPncp=str(dia),
                situacaoCompraItemResultadoId=1, unidadeOrgaoUfSigla='RJ',
                valorTotalHomologado='123.45', niFornecedor='00.000.000/0001-91',
                tipoPessoa='PJ', idCompraItem='S123', dataAtualizacaoPncp='2026-08-01T12:00')
    pf = dict(base, sequencialResultado=2, tipoPessoa='PF', niFornecedor='12345678909')
    cancelado = dict(base, sequencialResultado=3, dataCancelamentoPncp=str(dia))
    revisao_antiga = dict(base, dataAtualizacaoPncp='2026-08-01T11:00', valorTotalHomologado='1.00')
    insumo = [revisao_antiga, pf, base, cancelado]
    for _ in range(2):
        assert inserir(db, dia, lambda _: (insumo, len(insumo))) == 4
    assert resumo(db) == dict(resultados=2, compras=1, orgaos=0, ufs=1,
                              fornecedores_pj=1, com_ref_item=2, valor_homologado='246.90')
    assert db.execute('SELECT fornecedor_pj FROM homologadas WHERE resultado=2').fetchone()[0] is None
    assert comprovar_indices(db)
    assert cnpj('12.abc.345/01de-35') == '12ABC34501DE35'
    try:
        inserir(db, dia, lambda _: (insumo, 5))
    except ValueError:
        pass
    else:
        raise AssertionError('Deveria recusar uma página parcial.')
    assert resumo(db)['resultados'] == 2

    def duas_paginas(fim, total2=2):
        respostas = iter([
            dict(totalRegistros=2, totalPaginas=2, paginasRestantes=1, resultado=[base]),
            dict(totalRegistros=total2, totalPaginas=2, paginasRestantes=0, resultado=[fim]),
        ])
        return lambda _: next(respostas)

    assert len(ler_dia_completo(dia, duas_paginas(pf), 1)[0]) == 2
    for fake, msg in [
        (duas_paginas(dict(base, dataAtualizacaoPncp='2026-08-01T13:00')), 'repetida'),
        (duas_paginas(pf, total2=1), 'mudou'),
    ]:
        try:
            inserir(db, dia, lambda d: ler_dia_completo(d, fake, 1))
        except ValueError as erro:
            assert msg in str(erro), str(erro)
        else:
            raise AssertionError('Uma paginação incompatível não pode ser gravada.')
    assert resumo(db)['resultados'] == 2
    print('Autoteste OK: versão mais recente, idempotência, consultas, CPF excluído e paginação incompleta recusada.')
    if teste_estagio:
        try:
            guardar_estagio(db, teste_estagio, dia, dia+timedelta(1))
        except ValueError:
            pass
        else:
            raise AssertionError('Uma janela incompleta não pode ser gravada.')
        nome = guardar_estagio(db, teste_estagio, dia, dia)
        f = Path(teste_estagio)/nome
        assert stat.S_IMODE(f.stat().st_mode) == 0o600
        copia = sqlite3.connect(f.as_uri()+'?mode=ro', uri=True)
        try:
            assert resumo(copia) == resumo(db)
            assert comprovar_indices(copia)
        finally:
            copia.close()
        try:
            guardar_estagio(db, teste_estagio, dia, dia)
        except FileExistsError:
            pass
        else:
            raise AssertionError('O lote não pode sobrescrever o anterior.')
        print('Estágio OK: arquivo 0600 reaberto, metadados e índices válidos; publicação incompleta e sobrescrita recusadas.')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--de', type=date.fromisoformat)
    p.add_argument('--ate', type=date.fromisoformat)
    p.add_argument('--autoteste', action='store_true')
    p.add_argument('--estagio-privado', type=Path)
    a = p.parse_args()
    if a.autoteste:
        testar(a.estagio_privado)
        return
    if not a.de or not a.ate or not 0 <= (a.ate - a.de).days <= 30:
        p.error('Informe intervalo inclusivo de até 31 dias.')
    db = sqlite3.connect(':memory:')
    db.executescript(DDL)
    bruto = 0
    for n in range((a.ate - a.de).days+1):
        dia = a.de + timedelta(days=n)
        qtd = inserir(db, dia)
        bruto += qtd
        print(json.dumps({'dia':str(dia), 'linhas_recebidas':qtd}), flush=True)
    nome = guardar_estagio(db, a.estagio_privado, a.de, a.ate) if a.estagio_privado else None
    print(json.dumps(dict(resumo(db), fonte='Compras.gov Dados Abertos', estagio_local=nome,
                          de=str(a.de), ate=str(a.ate), linhas_recebidas=bruto,
                          consulta_compra_item_e_pj_dia=comprovar_indices(db)), ensure_ascii=False))


if __name__ == '__main__':
    main()
