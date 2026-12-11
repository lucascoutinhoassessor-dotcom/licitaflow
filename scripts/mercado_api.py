"""Carga diária da Análise de mercado a partir da API de dados abertos do Compras.gov (resultados de itens, Lei 14.133).

Uso:
  python3 scripts/mercado_api.py coletar --de 2026-09-01 --ate 2026-12-10 [--refazer]
  python3 scripts/mercado_api.py publicar
  python3 scripts/mercado_api.py diario          # o que a rotina agendada roda: completa a janela, refaz os últimos dias e publica

Guarda um resumo por dia e UF em dados-mercado/dias/AAAA-MM-DD.json.gz (só identificadores e somas, sem dados pessoais
além do CNPJ/CPF do fornecedor, que já é público no PNCP) e publica os arquivos que o app lê:
src/data/mercado-panorama-historico.json e src/data/mercado-indicadores-historico.json.

Regras (as mesmas do conciliador dos arquivos da SEGES, scripts/reconcile_csv.py):
- data do resultado (dataResultadoPncp) define o dia; a versão mais recente de cada resultado vale;
- conta só resultado ativo (situação 1, sem cancelamento), sem subcontratação e sem moeda estrangeira;
- em registro de preços, só o primeiro classificado (ordemClassificacaoSrp 1 ou vazia);
- UF é a da unidade compradora. Esfera e poder vêm do cadastro do órgão no PNCP; modalidade, do código da compra.

Um dia só é gravado quando todas as páginas vieram. Se a nova leitura de um dia trouxer bem menos resultados que a
anterior (queda acima de 30%), a anterior fica: a API às vezes responde pela metade.
"""
import argparse, gzip, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DIAS = RAIZ / 'dados-mercado' / 'dias'
ORGAOS = RAIZ / 'dados-mercado' / 'orgaos.json'
MODALIDADES_CACHE = RAIZ / 'dados-mercado' / 'modalidades.json'
SAIDA_PANORAMA = RAIZ / 'src' / 'data' / 'mercado-panorama-historico.json'
SAIDA_INDICADORES = RAIZ / 'src' / 'data' / 'mercado-indicadores-historico.json'
API = 'https://dadosabertos.compras.gov.br/modulo-contratacoes/3_consultarResultadoItensContratacoes_PNCP_14133'
PNCP_ORGAO = 'https://pncp.gov.br/api/pncp/v1/orgaos/{}'
PNCP_COMPRA = 'https://pncp.gov.br/api/consulta/v1/orgaos/{}/compras/{}/{}'
CONTROLE = re.compile(r'^(\d{14})-\d-(\d{6})/(\d{4})$')
UA = {'User-Agent': 'LicitaForce carga publica/1', 'Accept': 'application/json'}
UFS = set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split())
# Código da modalidade dentro do idCompra do Compras.gov (unidade 6 + modalidade 2 + número 5 + ano 4).
MODALIDADES = {'03': 'Concorrência - Eletrônica', '05': 'Pregão - Eletrônico', '06': 'Dispensa', '07': 'Inexigibilidade'}
MESES_PUBLICADOS = 4          # meses corridos publicados no app (o atual e os três anteriores)
DIAS_GUARDADOS = 400          # resumos diários guardados no repositório
QUEDA_MAXIMA = 0.30
BRT = timezone(timedelta(hours=-3))


def hoje_brt() -> date:
    return datetime.now(BRT).date()


def baixar_json(url: str, tentativas: int = 4, espera: float = 5.0):
    for n in range(tentativas):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if n == tentativas - 1:
                raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if n == tentativas - 1:
                raise
        time.sleep(espera * (n + 1))


def resultados_do_dia(dia: date) -> tuple[list[dict], int]:
    """Todas as páginas do dia. Levanta erro se alguma página faltar."""
    todos, pagina, total = [], 1, None
    while True:
        q = urllib.parse.urlencode({'pagina': pagina, 'tamanhoPagina': 500,
                                    'dataResultadoPncpInicial': dia.isoformat(), 'dataResultadoPncpFinal': dia.isoformat()})
        d = baixar_json(f'{API}?{q}')
        if not isinstance(d, dict) or not isinstance(d.get('resultado'), list):
            raise ValueError(f'Resposta inesperada da API em {dia} página {pagina}')
        total = d.get('totalRegistros', total)
        todos += d['resultado']
        if (d.get('paginasRestantes') or 0) <= 0:
            break
        pagina += 1
        if pagina > 400:
            raise ValueError(f'Páginas demais em {dia}')
    if total is not None and len(todos) != total:
        raise ValueError(f'{dia}: vieram {len(todos)} de {total} resultados')
    return todos, len(todos)


def ativo(r: dict) -> bool:
    return (r.get('situacaoCompraItemResultadoId') == 1 and not r.get('dataCancelamentoPncp')
            and not r.get('indicadorSubcontratacao') and not r.get('moedaEstrangeiraId')
            and r.get('ordemClassificacaoSrp') in (None, 1)
            and r.get('valorTotalHomologado') is not None and (r.get('unidadeOrgaoUfSigla') or '') in UFS)


def resumir_dia(dia: date, linhas: list[dict], total_api: int) -> dict:
    melhor = {}
    for r in linhas:
        if (r.get('dataResultadoPncp') or '')[:10] != dia.isoformat():
            continue
        k = (r.get('numeroControlePNCPCompra'), r.get('numeroItemPncp'), r.get('sequencialResultado'))
        if None in k:
            continue
        ts = r.get('dataAtualizacaoPncp') or r.get('dataInclusaoPncp') or ''
        if k not in melhor or ts > melhor[k][0]:
            melhor[k] = (ts, r)
    ufs: dict[str, dict] = {}
    for _, r in melhor.values():
        if not ativo(r):
            continue
        u = ufs.setdefault(r['unidadeOrgaoUfSigla'], {'valor': Decimal(0), 'resultados': 0, 'compras': {}, 'orgaos': set(), 'empresas': set(), 'itens': []})
        v = Decimal(str(r['valorTotalHomologado']))
        u['valor'] += v
        u['resultados'] += 1
        c = r['numeroControlePNCPCompra']
        mod = MODALIDADES.get((r.get('idCompra') or '')[6:8], '')
        o = r.get('orgaoEntidadeCnpj') or ''
        anterior = u['compras'].get(c)
        u['compras'][c] = [o, mod, (Decimal(anterior[2]) if anterior else Decimal(0)) + v]
        if o:
            u['orgaos'].add(o)
        if r.get('niFornecedor'):
            u['empresas'].add(r['niFornecedor'])
        u['itens'].append(r.get('idCompraItem') or '')
    return {'v': 1, 'dia': dia.isoformat(), 'coletado_em': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'total_api': total_api,
            'ufs': {uf: {'valor': format(x['valor'], 'f'), 'resultados': x['resultados'],
                         'compras': {c: [o, m, format(val, 'f')] for c, (o, m, val) in sorted(x['compras'].items())},
                         'orgaos': sorted(x['orgaos']), 'empresas': sorted(x['empresas']), 'itens': sorted(x['itens'])}
                    for uf, x in sorted(ufs.items())}}


def arquivo_dia(dia: date) -> Path:
    return DIAS / f'{dia.isoformat()}.json.gz'


def ler_dia(p: Path) -> dict | None:
    try:
        return json.loads(gzip.decompress(p.read_bytes()))
    except (OSError, ValueError):
        return None


def gravar_dia(resumo: dict) -> str:
    p = arquivo_dia(date.fromisoformat(resumo['dia']))
    antigo = ler_dia(p) if p.exists() else None
    if antigo:
        n_antigo = sum(u['resultados'] for u in antigo['ufs'].values())
        n_novo = sum(u['resultados'] for u in resumo['ufs'].values())
        if n_antigo and n_novo < n_antigo * (1 - QUEDA_MAXIMA):
            return f'mantido (nova leitura com {n_novo} resultados, antes {n_antigo})'
        if {k: v for k, v in antigo.items() if k != 'coletado_em'} == {k: v for k, v in resumo.items() if k != 'coletado_em'}:
            return 'sem mudança'
    DIAS.mkdir(parents=True, exist_ok=True)
    dados = json.dumps(resumo, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode()
    tmp = p.with_suffix('.tmp')
    tmp.write_bytes(gzip.compress(dados, compresslevel=9, mtime=0))
    os.replace(tmp, p)
    return 'gravado'


def coletar(de: date, ate: date, refazer: bool = False, so_dias: list[date] | None = None) -> list[str]:
    log = []
    dias = so_dias if so_dias is not None else [de + timedelta(n) for n in range((ate - de).days + 1)]
    for dia in dias:
        if not refazer and arquivo_dia(dia).exists():
            continue
        t0 = time.time()
        try:
            linhas, total = resultados_do_dia(dia)
            estado = gravar_dia(resumir_dia(dia, linhas, total))
            log.append(f'{dia} {total} resultados em {time.time() - t0:.0f}s: {estado}')
        except Exception as e:  # um dia com erro não derruba os outros; fica para a próxima rodada
            log.append(f'{dia} ERRO: {str(e)[:200]}')
        print(log[-1], flush=True)
    return log


def carregar_orgaos() -> dict:
    try:
        return json.loads(ORGAOS.read_text())
    except (OSError, ValueError):
        return {}


def completar_orgaos(cnpjs: set[str], limite: int = 4000) -> dict:
    """Esfera e poder de cada órgão, do cadastro do PNCP (guardado em dados-mercado/orgaos.json)."""
    from concurrent.futures import ThreadPoolExecutor
    cache = carregar_orgaos()
    faltam = sorted(c for c in cnpjs if c not in cache)[:limite]

    def um(c):
        try:
            d = baixar_json(PNCP_ORGAO.format(c), tentativas=2, espera=2)
        except Exception:
            return c, None
        esfera, poder = (d or {}).get('esferaId') or '', (d or {}).get('poderId') or ''
        return c, [esfera if esfera in ('F', 'E', 'M', 'D') else '', poder if poder in ('E', 'L', 'J') else '']

    with ThreadPoolExecutor(6) as ex:
        for c, v in ex.map(um, faltam):
            if v is not None:
                cache[c] = v
    ORGAOS.parent.mkdir(parents=True, exist_ok=True)
    ORGAOS.write_text(json.dumps(cache, sort_keys=True, separators=(',', ':')))
    return cache


def completar_modalidades(controles: set[str], limite: int = 3000) -> dict:
    """Modalidade das compras que o identificador do Compras.gov não traz (credenciamentos e outros sistemas),
    pela consulta da compra no PNCP; guardada em dados-mercado/modalidades.json."""
    from concurrent.futures import ThreadPoolExecutor
    try:
        cache = json.loads(MODALIDADES_CACHE.read_text())
    except (OSError, ValueError):
        cache = {}
    faltam = sorted(c for c in controles if c not in cache and CONTROLE.match(c))[:limite]
    if not faltam:
        return cache

    def uma(c):
        cnpj, seq, ano = CONTROLE.match(c).groups()
        try:
            d = baixar_json(PNCP_COMPRA.format(cnpj, ano, int(seq)), tentativas=2, espera=2)
        except Exception:
            return c, None
        nome = str((d or {}).get('modalidadeNome') or '').strip()[:60]
        return c, nome or None

    with ThreadPoolExecutor(6) as ex:
        for c, nome in ex.map(uma, faltam):
            if nome:
                cache[c] = nome
    MODALIDADES_CACHE.parent.mkdir(parents=True, exist_ok=True)
    MODALIDADES_CACHE.write_text(json.dumps(cache, ensure_ascii=False, sort_keys=True, separators=(',', ':')))
    return cache


ARQUIVO_SEGES = 'https://repositorio.dados.gov.br/seges/comprasgov/pncp/{a}/{m:02d}/compra_item_{a}_{m:02d}.csv.zip'


def baixar_itens_seges(meses: list[tuple[int, int]], pasta: Path) -> list[Path]:
    """Arquivos mensais de itens da SEGES (código de catálogo de cada item). Falta de um mês não impede a carga."""
    pasta.mkdir(parents=True, exist_ok=True)
    saida = []
    for a, m in meses:
        destino = pasta / f'compra_item_{a}_{m:02d}.csv.zip'
        if not destino.exists():
            try:
                req = urllib.request.Request(ARQUIVO_SEGES.format(a=a, m=m), headers=UA)
                with urllib.request.urlopen(req, timeout=600) as r, open(destino.with_suffix('.tmp'), 'wb') as f:
                    while bloco := r.read(1 << 20):
                        f.write(bloco)
                os.replace(destino.with_suffix('.tmp'), destino)
            except Exception as e:
                print(f'itens {a}-{m:02d} indisponível: {str(e)[:120]}', flush=True)
                continue
        saida.append(destino)
    return saida


def catalogo_dos_itens(arquivos: list[Path], procurados: set[str]) -> dict[str, int]:
    """id_compra_item → código do catálogo de compras, só para os itens que aparecem nos resultados."""
    import csv, io, zipfile
    achados: dict[str, int] = {}
    for arq in arquivos:
        try:
            with zipfile.ZipFile(arq) as z:
                info = next(x for x in z.infolist() if not x.is_dir())
                with io.TextIOWrapper(z.open(info), encoding='utf-8-sig', newline='') as fp:
                    for row in csv.DictReader(fp, delimiter=';'):
                        i = row.get('id_compra_item') or ''
                        c = (row.get('cod_item_catalogo') or '').strip()
                        if i in procurados and c.isdigit() and 0 < int(c) < 10**9:
                            achados[i] = int(c)
        except (OSError, ValueError, StopIteration, KeyError, zipfile.BadZipFile) as e:
            print(f'{arq.name} ignorado: {str(e)[:120]}', flush=True)
    return achados


def meses_para_catalogo(ini: date, hoje: date, antes: int = 6) -> list[tuple[int, int]]:
    """Os itens de uma compra entram no mês em que ela foi publicada, às vezes meses antes do resultado."""
    primeiro = ini.year * 12 + ini.month - 1 - antes
    ultimo = hoje.year * 12 + hoje.month - 1
    return [(n // 12, n % 12 + 1) for n in range(primeiro, ultimo + 1)]


def inicio_janela(hoje: date) -> date:
    m = hoje.year * 12 + hoje.month - 1 - (MESES_PUBLICADOS - 1)
    return date(m // 12, m % 12 + 1, 1)


def publicar(hoje: date | None = None, itens_seges: list[Path] | None = None) -> dict:
    """Junta os resumos diários da janela aos meses antigos já publicados (de outra fonte) e grava os arquivos do app."""
    hoje = hoje or hoje_brt()
    ini = inicio_janela(hoje)
    resumos = [r for p in sorted(DIAS.glob('*.json.gz')) if (r := ler_dia(p)) and ini.isoformat() <= r['dia'] < hoje.isoformat()]
    # Os últimos dias costumam chegar vazios (o governo publica os resultados com atraso): não entram como "zero".
    while resumos and not resumos[-1].get('total_api'):
        resumos.pop()
    if not resumos:
        raise SystemExit('Nenhum dia coletado na janela: nada publicado.')
    pan_antigo = json.loads(SAIDA_PANORAMA.read_text())
    ind_antigo = json.loads(SAIDA_INDICADORES.read_text())
    # Meses anteriores à janela continuam como estavam (com os seus próprios identificadores).
    pan_dias = [d for d in pan_antigo['dias'] if d['day'] < ini.isoformat()]
    ind_dias = [d for d in ind_antigo['dias'] if d['day'] < ini.isoformat()]
    # Identificadores novos começam depois dos antigos, para não colidir na contagem de distintos.
    base = {k: max([0, *(i for d in ind_dias for i in d.get(k) or [])]) for k in ('compras', 'orgaos', 'empresas', 'catalogo')}
    ids = {k: {} for k in base}

    def id_de(tipo: str, chave: str) -> int:
        t = ids[tipo]
        if chave not in t:
            t[chave] = base[tipo] + len(t) + 1
        return t[chave]

    catalogo = catalogo_dos_itens(itens_seges or [], {i for r in resumos for u in r['ufs'].values() for i in u.get('itens', []) if i})
    orgaos = completar_orgaos({c[0] for r in resumos for u in r['ufs'].values() for c in u['compras'].values() if c[0]})
    modalidades = completar_modalidades({k for r in resumos for u in r['ufs'].values() for k, c in u['compras'].items() if not c[1]})
    for r in resumos:
        for uf, u in sorted(r['ufs'].items()):
            if not u['resultados']:
                continue
            pan_dias.append({'day': r['dia'], 'uf': uf, 'amount': format(Decimal(u['valor']), '.8f'), 'outcomes': u['resultados']})
            eixos = {'esfera': {}, 'poder': {}, 'modalidade': {}}
            for controle, (orgao, mod, valor) in u['compras'].items():
                esfera, poder = orgaos.get(orgao, ['', ''])
                mod = mod or modalidades.get(controle, '')
                for eixo, classe in (('esfera', esfera), ('poder', poder), ('modalidade', mod)):
                    eixos[eixo][classe] = eixos[eixo].get(classe, Decimal(0)) + Decimal(valor)
            codigos = [catalogo[i] for i in u.get('itens', []) if i in catalogo]
            ind_dias.append({
                'day': r['dia'], 'uf': uf,
                'compras': sorted(id_de('compras', c) for c in u['compras']),
                'orgaos': sorted(id_de('orgaos', o) for o in u['orgaos']),
                'eixos': {e: [{'id': k, 'valor': format(v, '.8f')} for k, v in sorted(x.items())] for e, x in eixos.items()},
                'catalogo': sorted({id_de('catalogo', str(c)) for c in codigos}),
                'empresas': sorted(id_de('empresas', e) for e in u['empresas']),
                'resultadosComCatalogo': len(codigos),
                'resultadosComEmpresa': u['resultados'],
            })
    pan_dias.sort(key=lambda d: (d['day'], d['uf']))
    ind_dias.sort(key=lambda d: (d['day'], d['uf']))
    if len(pan_dias) > 20000:
        raise SystemExit('Linhas demais para o app (limite 20.000 dia×UF).')
    SAIDA_PANORAMA.write_text(json.dumps({'versao': 1, 'escopo': 'parcial', 'dias': pan_dias}, ensure_ascii=False, separators=(',', ':')) + '\n')
    SAIDA_INDICADORES.write_text(json.dumps({'versao': 1, 'dias': ind_dias}, ensure_ascii=False, separators=(',', ':')) + '\n')
    total = sum(u['resultados'] for r in resumos for u in r['ufs'].values())
    com_catalogo = sum(d.get('resultadosComCatalogo', 0) for d in ind_dias if d['day'] >= ini.isoformat())
    return {'de': resumos[0]['dia'], 'ate': resumos[-1]['dia'], 'dias': len(resumos), 'linhas': len(pan_dias),
            'resultados': total, 'com_catalogo': com_catalogo}


def limpar_antigos(hoje: date) -> None:
    corte = (hoje - timedelta(DIAS_GUARDADOS)).isoformat()
    for p in DIAS.glob('*.json.gz'):
        if p.name[:10] < corte:
            p.unlink()


# Os resultados de um dia aparecem na API ao longo da semana seguinte: relê todos os dias recentes.
DIAS_RELIDOS = 10


def diario() -> None:
    hoje = hoje_brt()
    ontem = hoje - timedelta(1)
    # Completa o que faltar na janela e relê os últimos dias, que o governo ainda completa.
    coletar(inicio_janela(hoje), ontem)
    coletar(None, None, refazer=True, so_dias=sorted({hoje - timedelta(n) for n in (*range(1, DIAS_RELIDOS + 1), 14, 21)}))
    limpar_antigos(hoje)
    pasta = Path(os.environ.get('MERCADO_ITENS_CACHE', '/tmp/compra-item-seges'))
    itens = baixar_itens_seges(meses_para_catalogo(inicio_janela(hoje), hoje), pasta)
    print(json.dumps(publicar(hoje, itens), ensure_ascii=False))


if __name__ == '__main__':
    a = argparse.ArgumentParser()
    a.add_argument('acao', choices=['coletar', 'publicar', 'diario'])
    a.add_argument('--de'); a.add_argument('--ate'); a.add_argument('--refazer', action='store_true')
    x = a.parse_args()
    if x.acao == 'coletar':
        log = coletar(date.fromisoformat(x.de), date.fromisoformat(x.ate), x.refazer)
        sys.exit(1 if log and all('ERRO' in l for l in log) else 0)
    elif x.acao == 'publicar':
        hoje = hoje_brt()
        pasta = Path(os.environ.get('MERCADO_ITENS_CACHE', '/tmp/compra-item-seges'))
        print(json.dumps(publicar(hoje, baixar_itens_seges(meses_para_catalogo(inicio_janela(hoje), hoje), pasta)), ensure_ascii=False))
    else:
        diario()
