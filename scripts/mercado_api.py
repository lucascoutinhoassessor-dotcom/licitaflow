"""Carga diária da Análise de mercado a partir da API de dados abertos do Compras.gov (resultados de itens, Lei 14.133).

Uso:
  python3 scripts/mercado_api.py coletar --de 2026-09-01 --ate 2026-12-10 [--refazer]
  python3 scripts/mercado_api.py publicar
  python3 scripts/mercado_api.py diario          # o que a rotina agendada roda: completa a janela, refaz os últimos dias e publica

Guarda um resumo por dia e UF em dados-mercado/dias/AAAA-MM-DD.json.gz (só identificadores e somas, sem dados pessoais
além do CNPJ/CPF do fornecedor, que já é público no PNCP) e publica um arquivo por mês que o servidor lê
(server/dados-mercado-historico/AAAA-MM.json.gz, consultado por /api/mercado?acao=historico). Os meses fechados não
mudam mais: a rodada diária só refaz os meses recentes, onde o governo ainda completa os resultados.

Regras (as mesmas do conciliador dos arquivos da SEGES, scripts/reconcile_csv.py):
- data do resultado (dataResultadoPncp) define o dia; a versão mais recente de cada resultado vale;
- conta só resultado ativo (situação 1, sem cancelamento), sem subcontratação e sem moeda estrangeira;
- em registro de preços, só o primeiro classificado (ordemClassificacaoSrp 1 ou vazia);
- UF é a da unidade compradora. Esfera e poder vêm do cadastro do órgão no PNCP; modalidade, do código da compra.

Um dia só é gravado quando todas as páginas vieram. Se a nova leitura de um dia trouxer bem menos resultados que a
anterior (queda acima de 30%), a anterior fica: a API às vezes responde pela metade.
"""
import argparse, base64, gzip, hashlib, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DIAS = RAIZ / 'dados-mercado' / 'dias'
ORGAOS = RAIZ / 'dados-mercado' / 'orgaos.json'
MODALIDADES_CACHE = RAIZ / 'dados-mercado' / 'modalidades.json'
MESES_SAIDA = RAIZ / 'server' / 'dados-mercado-historico'
API = 'https://dadosabertos.compras.gov.br/modulo-contratacoes/3_consultarResultadoItensContratacoes_PNCP_14133'
PNCP_ORGAO = 'https://pncp.gov.br/api/pncp/v1/orgaos/{}'
PNCP_COMPRA = 'https://pncp.gov.br/api/consulta/v1/orgaos/{}/compras/{}/{}'
CONTROLE = re.compile(r'^(\d{14})-\d-(\d{6})/(\d{4})$')
UA = {'User-Agent': 'LicitaForce carga publica/1', 'Accept': 'application/json'}
UFS = set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split())
# Código da modalidade dentro do idCompra do Compras.gov (unidade 6 + modalidade 2 + número 5 + ano 4).
MODALIDADES = {'03': 'Concorrência - Eletrônica', '05': 'Pregão - Eletrônico', '06': 'Dispensa', '07': 'Inexigibilidade'}
MESES_PUBLICADOS = 36         # histórico consultado pelo app: três anos (a partir de jan/2024, início da Lei 14.133 obrigatória)
INICIO_HISTORICO = date(2024, 1, 1)
MESES_ABERTOS = 2             # meses refeitos todo dia (o atual e o anterior); os anteriores ficam como foram publicados
DIAS_GUARDADOS = 400          # resumos diários guardados no repositório
QUEDA_MAXIMA = 0.30
# 2: guarda as empresas vencedoras; 3: coleta por faixas de valor (a paginação da API repetia e pulava resultados).
VERSAO_DIA = 3
# Uma compra acima disso no valor homologado é quase sempre erro de digitação no portal (ex.: dispensa municipal de
# R$ 108 bi em 01/04/2026). Fica fora das somas de valor, conta nas compras e órgãos, e a tela avisa quantas saíram.
VALOR_SUSPEITO = Decimal(1_000_000_000)
BRT = timezone(timedelta(hours=-3))


def hoje_brt() -> date:
    return datetime.now(BRT).date()


def baixar_json(url: str, tentativas: int = 4, espera: float = 5.0):
    for n in range(tentativas):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                # O servidor pode pedir uma pausa maior que a duração do job.
                # Não insista nem passe à próxima faixa nesse caso.
                atraso = e.headers.get('Retry-After', '') if e.headers else ''
                if not atraso.isdigit() or int(atraso)>120 or n == tentativas-1:
                    raise
                time.sleep(max(int(atraso), espera * 2 ** n))
                continue
            if e.code == 404:
                return None
            if n == tentativas - 1:
                raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if n == tentativas - 1:
                raise
        time.sleep(espera * 2 ** n)


def _pagina_unica(dia: date, de: float, ate: float, pagina: int = 1, extra: dict | None = None) -> dict:
    q = urllib.parse.urlencode({**(extra or {}), 'pagina': pagina, 'tamanhoPagina': 500, 'situacaoCompraItemResultadoId': 1,
                                'dataResultadoPncpInicial': dia.isoformat(), 'dataResultadoPncpFinal': dia.isoformat(),
                                'valorTotalHomologadoInicial': f'{de:.2f}', 'valorTotalHomologadoFinal': f'{ate:.2f}'})
    d = baixar_json(f'{API}?{q}')
    if not isinstance(d, dict) or not isinstance(d.get('resultado'), list):
        raise ValueError(f'Resposta inesperada da API em {dia} ({de}–{ate})')
    n = d.get('totalRegistros')
    if type(n) is not int or n < len(d['resultado']) or (n and not d['resultado']):
        raise ValueError(f'Total incompatível em {dia}')
    return d


def _mesmo_valor(dia: date, de: float, ate: float, total: int) -> list[dict]:
    achados: dict = {}
    for porte in (1, 2, 3, 4, 5):
        extra = {'porteFornecedorId': porte}
        d = _pagina_unica(dia, de, ate, 1, extra)
        n = d.get('totalRegistros') or 0
        linhas = list(d['resultado'])
        for pagina in range(2, (n + 499) // 500 + 1):
            linhas += _pagina_unica(dia, de, ate, pagina, extra)['resultado']
        for r in linhas:
            achados[(r.get('numeroControlePNCPCompra'), r.get('numeroItemPncp'), r.get('sequencialResultado'))] = r
    if len(achados) < total:   # porte fora de 1–5: percorre tudo sem filtro
        for pagina in range(1, (total + 499) // 500 + 1):
            for r in _pagina_unica(dia, de, ate, pagina)['resultado']:
                achados[(r.get('numeroControlePNCPCompra'), r.get('numeroItemPncp'), r.get('sequencialResultado'))] = r
    return list(achados.values())


def resultados_do_dia(dia: date) -> tuple[list[dict], int]:
    """Resultados ativos do dia, em faixas de valor que cabem numa página só.

    A paginação da API não é estável: num dia com 5.844 resultados, as 12 páginas trouxeram 637 repetidos e deixaram
    outros tantos de fora. Por isso cada consulta é dividida pela faixa de valor homologado até vir em uma página."""
    todos: dict = {}
    esperado = None

    def registrar(r):
        chave = (r.get('numeroControlePNCPCompra'), r.get('numeroItemPncp'), r.get('sequencialResultado'))
        if None in chave or (r.get('dataResultadoPncp') or '')[:10] != dia.isoformat():
            raise ValueError(f'Identificação ou data inválida em {dia}')
        anterior = todos.get(chave)
        def revisao(item):
            return item.get('dataAtualizacaoPncp') or item.get('dataInclusaoPncp') or ''
        if anterior is None or revisao(r) > revisao(anterior):
            todos[chave] = r

    faixas = [(0.0, 1e13)]
    consultas = 0
    while faixas:
        de, ate = faixas.pop()
        d = _pagina_unica(dia, de, ate)
        consultas += 1
        if consultas > 600:
            raise ValueError(f'Consultas demais em {dia}')
        total = d.get('totalRegistros') or 0
        if esperado is None:
            esperado = total
        if total > len(d['resultado']):
            if ate - de < 0.02:
                # Centenas de resultados com o mesmo valor (itens repetidos de uma ata): separa pelo porte do fornecedor e,
                # se ainda não couber, percorre as páginas tirando os repetidos.
                for r in _mesmo_valor(dia, de, ate, total):
                    registrar(r)
                continue
            meio = round((de * ate) ** 0.5 if de > 0 else min(ate / 2, 1000.0), 2)
            meio = min(max(meio, de + 0.01), ate - 0.01)
            faixas += [(de, meio), (meio, ate)]
            continue
        for r in d['resultado']:
            registrar(r)
    if len(todos) != esperado:
        raise ValueError(f'Cobertura divergente em {dia}: {len(todos)} chaves únicas de {esperado} resultados')
    return list(todos.values()), esperado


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
    fornecedores: dict[str, dict] = {}
    for _, r in melhor.values():
        if not ativo(r):
            continue
        if r.get('niFornecedor'):
            f = fornecedores.setdefault(r['niFornecedor'], {'n': '', 'p': '', 'c': {}})
            f['n'] = f['n'] or (r.get('nomeRazaoSocialFornecedor') or '').strip()
            f['p'] = f['p'] or (r.get('porteFornecedorNome') or '')
            c = f['c'].setdefault(r['numeroControlePNCPCompra'], [0, Decimal(0)])
            c[0] += 1
            c[1] += Decimal(str(r['valorTotalHomologado']))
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
    return {'v': VERSAO_DIA, 'dia': dia.isoformat(), 'coletado_em': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'total_api': total_api,
            'ufs': {uf: {'valor': format(x['valor'], 'f'), 'resultados': x['resultados'],
                         'compras': {c: [o, m, format(val, 'f')] for c, (o, m, val) in sorted(x['compras'].items())},
                         'orgaos': sorted(x['orgaos']), 'empresas': sorted(x['empresas']), 'itens': sorted(x['itens'])}
                    for uf, x in sorted(ufs.items())},
            # Por empresa vencedora: nome, porte e, por compra, [itens, valor]. Órgão, UF e modalidade vêm da compra em `ufs`.
            'fornecedores': {ni: {'n': f['n'], 'p': f['p'], 'c': {c: [n, format(v, 'f')] for c, (n, v) in sorted(f['c'].items())}}
                             for ni, f in sorted(fornecedores.items())}}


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
    """Coleta os dias que faltam e os gravados em versão anterior a VERSAO_DIA; com refazer=True, todos."""
    log = []
    dias = so_dias if so_dias is not None else [de + timedelta(n) for n in range((ate - de).days + 1)]
    for dia in dias:
        if not refazer and arquivo_dia(dia).exists() and (ler_dia(arquivo_dia(dia)) or {}).get('v', 1) >= VERSAO_DIA:
            continue
        t0 = time.time()
        try:
            linhas, total = resultados_do_dia(dia)
            estado = gravar_dia(resumir_dia(dia, linhas, total))
            log.append(f'{dia} {total} resultados em {time.time() - t0:.0f}s: {estado}')
        except urllib.error.HTTPError as e:
            if e.code == 429:
                raise
            log.append(f'{dia} ERRO: HTTP {e.code}')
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
    return max(date(m // 12, m % 12 + 1, 1), INICIO_HISTORICO)


def mes_de(d: date) -> str:
    return d.isoformat()[:7]


def meses_entre(de: date, ate: date) -> list[str]:
    a, b = de.year * 12 + de.month - 1, ate.year * 12 + ate.month - 1
    return [f'{n // 12:04d}-{n % 12 + 1:02d}' for n in range(a, b + 1)]


def arquivo_mes(mes: str) -> Path:
    return MESES_SAIDA / f'{mes}.json.gz'


def chaves(valores) -> str:
    """Identificadores como hash de 32 bits (Uint32, little-endian, em base64): o servidor só conta distintos, e o
    mesmo valor tem o mesmo número em qualquer mês, sem dicionário compartilhado. Colisões são raras (~0,02% em 1,5 mi)."""
    nums = sorted({int.from_bytes(hashlib.blake2b(str(v).encode(), digest_size=4).digest(), 'little') for v in valores if v})
    return base64.b64encode(b''.join(n.to_bytes(4, 'little') for n in nums)).decode()


def meses_a_refazer(hoje: date, todos: bool = False) -> list[str]:
    """Os meses abertos, os que ainda não têm arquivo e, com todos=True, a janela inteira."""
    janela = meses_entre(inicio_janela(hoje), hoje)
    abertos = set(janela[-MESES_ABERTOS:])
    return [m for m in janela if todos or m in abertos or not arquivo_mes(m).exists()]


def publicar(hoje: date | None = None, itens_seges: list[Path] | None = None, meses: list[str] | None = None) -> dict:
    """Monta o arquivo de cada mês a refazer a partir dos resumos diários e grava em server/dados-mercado-historico."""
    hoje = hoje or hoje_brt()
    meses = meses if meses is not None else meses_a_refazer(hoje)
    resumos = [r for p in sorted(DIAS.glob('*.json.gz')) if (r := ler_dia(p)) and r['dia'][:7] in meses and r['dia'] < hoje.isoformat()]
    # Os últimos dias costumam chegar vazios (o governo publica os resultados com atraso): não entram como "zero".
    while resumos and not resumos[-1].get('total_api'):
        resumos.pop()
    if not resumos:
        raise SystemExit('Nenhum dia coletado nos meses a refazer: nada publicado.')
    catalogo = catalogo_dos_itens(itens_seges or [], {i for r in resumos for u in r['ufs'].values() for i in u.get('itens', []) if i})
    orgaos = completar_orgaos({c[0] for r in resumos for u in r['ufs'].values() for c in u['compras'].values() if c[0]})
    modalidades = completar_modalidades({k for r in resumos for u in r['ufs'].values() for k, c in u['compras'].items() if not c[1]})
    por_mes: dict[str, list] = {}
    for r in resumos:
        for uf, u in sorted(r['ufs'].items()):
            if not u['resultados']:
                continue
            eixos = {'esfera': {}, 'poder': {}, 'modalidade': {}}
            soma, fora, valor_fora = Decimal(0), 0, Decimal(0)
            for controle, (orgao, mod, valor) in u['compras'].items():
                if Decimal(valor) > VALOR_SUSPEITO:
                    fora += 1; valor_fora += Decimal(valor)
                    continue
                soma += Decimal(valor)
                esfera, poder = orgaos.get(orgao, ['', ''])
                mod = mod or modalidades.get(controle, '')
                for eixo, classe in (('esfera', esfera), ('poder', poder), ('modalidade', mod)):
                    eixos[eixo][classe] = eixos[eixo].get(classe, Decimal(0)) + Decimal(valor)
            codigos = [catalogo[i] for i in u.get('itens', []) if i in catalogo]
            linha = {
                'day': r['dia'], 'uf': uf, 'amount': format(soma, '.8f'), 'outcomes': u['resultados'],
                'eixos': {e: [{'id': k, 'valor': format(v, '.8f')} for k, v in sorted(x.items())] for e, x in eixos.items()},
                'comCatalogo': len(codigos),
                'h': {'compras': chaves(u['compras']), 'orgaos': chaves(u['orgaos']), 'empresas': chaves(u['empresas']),
                      'catalogo': chaves(codigos)},
            }
            if fora:
                linha['suspeitas'] = {'compras': fora, 'valor': format(valor_fora, '.2f')}
            por_mes.setdefault(r['dia'][:7], []).append(linha)
    MESES_SAIDA.mkdir(parents=True, exist_ok=True)
    gravados = []
    for mes, linhas in sorted(por_mes.items()):
        linhas.sort(key=lambda d: (d['day'], d['uf']))
        dados = json.dumps({'versao': 2, 'mes': mes, 'dias': linhas}, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode()
        p = arquivo_mes(mes)
        if p.exists() and gzip.decompress(p.read_bytes()) == dados:
            continue
        tmp = p.with_suffix('.tmp')
        tmp.write_bytes(gzip.compress(dados, compresslevel=9, mtime=0))
        os.replace(tmp, p)
        gravados.append(mes)
    total = sum(u['resultados'] for r in resumos for u in r['ufs'].values())
    com_catalogo = sum(d['comCatalogo'] for ls in por_mes.values() for d in ls)
    return {'de': resumos[0]['dia'], 'ate': resumos[-1]['dia'], 'dias': len(resumos), 'meses': sorted(por_mes),
            'gravados': gravados, 'resultados': total, 'com_catalogo': com_catalogo}


def limpar_antigos(hoje: date) -> None:
    corte = (hoje - timedelta(DIAS_GUARDADOS)).isoformat()
    for p in DIAS.glob('*.json.gz'):
        if p.name[:10] < corte:
            p.unlink()


# Os resultados de um dia aparecem na API ao longo da semana seguinte: relê todos os dias recentes.
DIAS_RELIDOS = 10
EMPRESAS_SAIDA = RAIZ / 'server' / 'dados-empresas-mercado'
PARTES_EMPRESAS = 16


def parte_empresa(cnpj: str) -> str:
    """Primeiro caractere hex do sha256 do CNPJ: 16 partes por mês, a consulta lê uma de cada mês."""
    return hashlib.sha256(cnpj.encode()).hexdigest()[0]


def publicar_empresas(meses: list[str], hoje: date | None = None) -> dict:
    """Índice das empresas vencedoras por mês (server/dados-empresas-mercado/AAAA-MM/x.json.gz), a partir dos dias v2.

    Cada compra vencida vira [dia, órgão (índice), UF, modalidade (índice), itens, valor, controle]; valor null quando a
    compra inteira passa de VALOR_SUSPEITO (mesma regra da Análise de mercado). Mês com algum dia ainda sem as empresas
    (versão 1) não é publicado, para não sair pela metade."""
    hoje = hoje or hoje_brt()
    gravados, pulados, empresas = [], [], 0
    modalidades = completar_modalidades(set(), 0)
    for mes in meses:
        resumos = [r for p in sorted(DIAS.glob(f'{mes}-*.json.gz')) if (r := ler_dia(p)) and r['dia'] < hoje.isoformat()]
        if not resumos or any(r.get('v', 1) < 2 for r in resumos):
            pulados.append(mes)
            continue
        partes: dict[str, dict] = {}
        for r in resumos:
            compras = {c: (uf, o, mod, Decimal(v)) for uf, u in r['ufs'].items() for c, (o, mod, v) in u['compras'].items()}
            for ni, f in r['fornecedores'].items():
                if len(ni) != 14:
                    continue   # pessoa física não entra
                parte = partes.setdefault(parte_empresa(ni), {'orgaos': {}, 'modalidades': {}, 'empresas': {}})
                e = parte['empresas'].setdefault(ni, {'n': '', 'p': '', 'c': []})
                e['n'], e['p'] = f['n'] or e['n'], f['p'] or e['p']
                for c, (n, v) in f['c'].items():
                    if c not in compras:
                        continue
                    uf, o, mod, total = compras[c]
                    mod = mod or modalidades.get(c, '')
                    oi = parte['orgaos'].setdefault(o, len(parte['orgaos']))
                    mi = parte['modalidades'].setdefault(mod, len(parte['modalidades']))
                    e['c'].append([int(r['dia'][8:]), oi, uf, mi, n, None if total > VALOR_SUSPEITO else float(Decimal(v)), c])
        pasta = EMPRESAS_SAIDA / mes
        pasta.mkdir(parents=True, exist_ok=True)
        mudou = False
        for x in '0123456789abcdef':
            p = partes.get(x, {'orgaos': {}, 'modalidades': {}, 'empresas': {}})
            for e in p['empresas'].values():
                e['c'].sort(key=lambda c: (c[0], c[6]))
            dados = json.dumps({'versao': 1, 'mes': mes, 'parte': x, 'orgaos': list(p['orgaos']), 'modalidades': list(p['modalidades']),
                                'empresas': p['empresas']}, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode()
            arq = pasta / f'{x}.json.gz'
            if arq.exists() and gzip.decompress(arq.read_bytes()) == dados:
                continue
            tmp = arq.with_suffix('.tmp')
            tmp.write_bytes(gzip.compress(dados, compresslevel=9, mtime=0))
            os.replace(tmp, arq)
            mudou = True
        empresas += sum(len(p['empresas']) for p in partes.values())
        if mudou:
            gravados.append(mes)
    return {'gravados': gravados, 'pulados': pulados, 'empresas_mes': empresas}


def conferir_leituras(log):
    problemas = [linha for linha in log if ' ERRO:' in linha or 'mantido (' in linha]
    if problemas:
        raise RuntimeError(f'Leituras não confirmadas ({len(problemas)}): ' + '; '.join(problemas[:5]))


def dias_ausentes(mes: str, hoje: date) -> list[date]:
    primeiro = date.fromisoformat(mes + '-01')
    fim = min(hoje, date(primeiro.year + primeiro.month // 12, primeiro.month % 12 + 1, 1))
    faltam = []
    for n in range((fim - primeiro).days):
        d = primeiro + timedelta(n)
        resumo = ler_dia(arquivo_dia(d))
        if not resumo or resumo.get('dia') != d.isoformat() or type(resumo.get('total_api')) is not int:
            faltam.append(d)
    return faltam


def diario() -> None:
    hoje = hoje_brt()
    # Uma partição histórica perdida não pode disparar três anos de consultas.
    janela = meses_entre(inicio_janela(hoje), hoje)
    meses = janela[-MESES_ABERTOS:]
    reler = {hoje - timedelta(n) for n in (*range(1, DIAS_RELIDOS + 1), 14, 21)}
    faltas = {d for mes in meses for d in dias_ausentes(mes, hoje)}
    # Mesmo orçamento diário: não baixa ontem duas vezes. Guarda dias válidos para retomada.
    prioritarios = sorted(faltas, reverse=True) + sorted(reler - faltas, reverse=True)
    log = coletar(None, None, refazer=True, so_dias=prioritarios[:13])
    conferir_leituras(log)
    pendentes = [d for mes in meses for d in dias_ausentes(mes, hoje)]
    if pendentes:
        raise RuntimeError(f'Faltam {len(pendentes)} dias. Primeiro dia pendente: {pendentes[0]}')
    antigos = [m for m in janela[:-MESES_ABERTOS] if not arquivo_mes(m).exists()]
    if antigos:
        print('::warning::Meses históricos pendentes: ' + ', '.join(antigos), flush=True)
    pasta = Path(os.environ.get('MERCADO_ITENS_CACHE', '/tmp/compra-item-seges'))
    itens = baixar_itens_seges(meses_para_catalogo(date.fromisoformat(meses[0] + '-01'), hoje), pasta)
    print(json.dumps(publicar(hoje, itens, meses), ensure_ascii=False))
    # No dia 1º o mês novo ainda não tem nenhum dia fechado: não há índice a montar, e isso não é falha.
    empresas = publicar_empresas([m for m in meses if f'{m}-01' < hoje.isoformat()], hoje)
    print(json.dumps(empresas, ensure_ascii=False))
    if empresas['pulados']:
        raise RuntimeError('Índice de empresas incompleto')


if __name__ == '__main__':
    a = argparse.ArgumentParser()
    a.add_argument('acao', choices=['coletar', 'publicar', 'empresas', 'diario'])
    a.add_argument('--de'); a.add_argument('--ate'); a.add_argument('--refazer', action='store_true')
    a.add_argument('--meses', help='publicar: meses a montar (AAAA-MM,AAAA-MM); padrão: abertos e os que faltam')
    x = a.parse_args()
    if x.acao == 'coletar':
        log = coletar(date.fromisoformat(x.de), date.fromisoformat(x.ate), x.refazer)
        conferir_leituras(log)
    elif x.acao == 'publicar':
        hoje = hoje_brt()
        meses = x.meses.split(',') if x.meses else meses_a_refazer(hoje)
        pasta = Path(os.environ.get('MERCADO_ITENS_CACHE', '/tmp/compra-item-seges'))
        ultimo = date.fromisoformat(meses[-1] + '-01')
        itens = baixar_itens_seges(meses_para_catalogo(date.fromisoformat(meses[0] + '-01'), min(hoje, date(ultimo.year + ultimo.month // 12, ultimo.month % 12 + 1, 1))), pasta)
        print(json.dumps(publicar(hoje, itens, meses), ensure_ascii=False))
    elif x.acao == 'empresas':
        hoje = hoje_brt()
        meses = x.meses.split(',') if x.meses else meses_entre(inicio_janela(hoje), hoje)
        print(json.dumps(publicar_empresas(meses, hoje), ensure_ascii=False))
    else:
        diario()
