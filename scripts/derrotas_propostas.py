"""Monta o resumo de vitórias e derrotas por empresa a partir das propostas oficiais do Compras.gov.

Fonte: https://repositorio.dados.gov.br/seges/comprasgov/propostas/{ano}/{mes}/propostas-{ano}-{mes}.csv.zip
(todas as propostas dos itens homologados, desde 2022, atualizado aos domingos).

Uso:
  python3 scripts/derrotas_propostas.py montar SAIDA [--de 2022-01] [--ate 2026-12] [--pasta CACHE]
  python3 scripts/derrotas_propostas.py montar SAIDA --arquivos a.zip b.zip   (sem rede, para testes)

  python3 scripts/derrotas_propostas.py enviar SAIDA --url https://licitaforce.com.br   (só no GitHub Actions: usa o token OIDC)

  Com --ranking ARQUIVO.db, o `montar` também guarda o ranking de cada item (scripts/ranking_itens.py), e
  python3 scripts/derrotas_propostas.py enviar-ranking ARQUIVO.db   manda só as compras que mudaram.

Saída: SAIDA/manifesto.json e SAIDA/<2 hex de sha256(cnpj)>.json.gz (256 partes).
Cada parte é {cnpj: empresa}, empresa = {
  "n": nome,
  "m": [[mes, itens, vitorias, derrotas, valor_vencido, valor_para_concorrentes], ...]   (reais inteiros; valor_para_concorrentes
       soma o valor final de quem venceu os itens que ela perdeu)
  "r": [[cnpj_ou_vazio, nome, vezes, valor], ...]   quem venceu os itens que ela perdeu (últimos 24 meses)
  "d": [[dia, controle_pncp, item, descricao, unidade, quantidade, valor_dela, posicao, cnpj_vencedor, nome_vencedor, valor_vencedor, uasg], ...]
       as derrotas mais recentes (posicao 0 = proposta sem classificação: desclassificada, inabilitada ou recusada)
}
Não guarda CPF: propostas de pessoa física ficam fora, e como vencedora aparecem só como "Pessoa física".
"""
import argparse, csv, gzip, hashlib, heapq, io, json, re, sys, time, urllib.error, urllib.request, zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

BASE = 'https://repositorio.dados.gov.br/seges/comprasgov/propostas'
UA = {'User-Agent': 'LicitaForce carga publica/1'}
MAX_DERROTAS = 15
MAX_RIVAIS = 8
MESES_RIVAIS = 24
PESSOA_FISICA = 'Pessoa física'
TETO_ITEM = 2e9  # R$ 2 bilhões por item: acima disso é erro de digitação na proposta


def url_mes(mes: str) -> str:
    ano, m = mes.split('-')
    return f'{BASE}/{ano}/{m}/propostas-{ano}-{m}.csv.zip'


def meses_entre(de: str, ate: str) -> list[str]:
    a, m = map(int, de.split('-'))
    fim = tuple(map(int, ate.split('-')))
    saida = []
    while (a, m) <= fim:
        saida.append(f'{a:04d}-{m:02d}')
        a, m = (a + 1, 1) if m == 12 else (a, m + 1)
    return saida


def mes_menos(mes: str, n: int) -> str:
    a, m = map(int, mes.split('-'))
    t = a * 12 + (m - 1) - n
    return f'{t // 12:04d}-{t % 12 + 1:02d}'


def baixar(mes: str, pasta: Path, tentativas: int = 8, espera: float = 60.0) -> Path | None:
    """Baixa o mês. O servidor do governo às vezes recusa conexões por alguns minutos: espera até ~20 min no total."""
    destino = pasta / f'propostas-{mes}.csv.zip'
    for n in range(tentativas):
        try:
            req = urllib.request.Request(url_mes(mes), headers=UA)
            with urllib.request.urlopen(req, timeout=900) as r, open(destino.with_suffix('.tmp'), 'wb') as f:
                while bloco := r.read(1 << 20):
                    f.write(bloco)
            destino.with_suffix('.tmp').replace(destino)
            zipfile.ZipFile(destino).testzip()
            return destino
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            erro = e
        except Exception as e:  # rede instável do repositório
            erro = e
        if n < tentativas - 1:
            print(f'{mes}: tentativa {n + 1} falhou ({erro}); nova tentativa em {min(espera * (n + 1), 300):.0f}s', flush=True)
            time.sleep(min(espera * (n + 1), 300))
    raise RuntimeError(f'não consegui baixar {mes}: {erro}')


def numero(v: str) -> float:
    try:
        x = float(v) if v else 0.0
    except ValueError:
        return 0.0
    return x if x == x and 0 <= x < 1e13 else 0.0


def valor_final(neg: str, lance: str, prop: str) -> float:
    for v in (neg, lance, prop):
        if v:
            return numero(v)
    return 0.0


def total(unitario: float, qtd: float) -> float:
    """Valor total do item (os valores do arquivo são unitários). Valores absurdos (digitação) ficam de fora das somas."""
    t = unitario * (qtd or 1)
    return t if t <= TETO_ITEM else 0.0


def doc(ident: str) -> str:
    d = ''.join(c for c in ident if c.isdigit())
    return d if len(d) == 14 else ''


class Montador:
    def __init__(self, mes_final: str):
        self.mes_final = mes_final
        self.mes_rivais = mes_menos(mes_final, MESES_RIVAIS - 1)
        self.nomes: dict[str, str] = {}
        self.meses: dict[str, dict[str, list]] = defaultdict(dict)  # cnpj -> mes -> [itens, vit, der, vv, vp]
        self.rivais: dict[str, Counter] = defaultdict(Counter)
        self.valor_rival: dict[str, Counter] = defaultdict(Counter)
        self.derrotas: dict[str, list] = defaultdict(list)  # heap das mais recentes
        self.recibo: list[dict] = []
        self.seq = 0

    def ler(self, arquivo: Path, mes_rotulo: str):
        z = zipfile.ZipFile(arquivo)
        nome = next(n for n in z.namelist() if n.endswith('.csv'))
        f = io.TextIOWrapper(z.open(nome), encoding='utf-8-sig', newline='')
        r = csv.reader(f, delimiter=';')
        cab = next(r)
        i = {k.strip().strip('"'): n for n, k in enumerate(cab)}
        obrig = ['id_compra_item', 'identificacao_participante', 'nome_participante', 'classificacao', 'valor_proposta_calculado',
                 'valor_lance_calculado', 'valor_negociado_julgamento_calculado', 'numero_controle_pncp', 'numero_item', 'descricao',
                 'sigla_unidade_fornecimento', 'quantidade_solicitada', 'numero_uasg', 'data_hora_alteracao_homologacao', 'data_hora_inclusao']
        falta = [k for k in obrig if k not in i]
        if falta:
            raise ValueError(f'colunas ausentes em {arquivo.name}: {falta}')
        c = {k: i[k] for k in obrig}
        itens: dict[str, list] = {}
        propostas: dict[str, list] = defaultdict(list)
        linhas = 0
        for row in r:
            if len(row) < len(cab):
                continue
            linhas += 1
            item = row[c['id_compra_item']]
            if item not in itens:
                dia = (row[c['data_hora_alteracao_homologacao']] or row[c['data_hora_inclusao']])[:10]
                itens[item] = [dia, row[c['numero_controle_pncp']], row[c['numero_item']], row[c['descricao']][:90],
                               row[c['sigla_unidade_fornecimento']][:12], numero(row[c['quantidade_solicitada']]), row[c['numero_uasg']]]
            ident = row[c['identificacao_participante']]
            cnpj = doc(ident)
            if cnpj and cnpj not in self.nomes:
                self.nomes[cnpj] = row[c['nome_participante']].strip()[:80]
            cls = row[c['classificacao']].strip()
            posicao = int(cls) if cls.isdigit() else 0
            propostas[item].append((cnpj, posicao, valor_final(row[c['valor_negociado_julgamento_calculado']],
                                                              row[c['valor_lance_calculado']], row[c['valor_proposta_calculado']])))
        sem_vencedor = 0
        for item, ps in propostas.items():
            vencedores = [p for p in ps if p[1] == 1]
            if not vencedores:
                sem_vencedor += 1
                continue
            dia, controle, num, desc, unid, qtd, uasg = itens[item]
            mes = dia[:7] if len(dia) >= 7 and dia[:2] == '20' else mes_rotulo
            ganhou = {p[0] for p in vencedores if p[0]}
            v = min(vencedores, key=lambda p: p[2])
            total_vencedor = total(v[2], qtd)
            for cnpj, posicao, valor in ps:
                if not cnpj or (cnpj in ganhou and posicao != 1):
                    continue  # pessoa física, ou a mesma empresa com outra linha no item que venceu
                agg = self.meses[cnpj].setdefault(mes, [0, 0, 0, 0, 0.0, 0.0])
                agg[0] += 1
                if cnpj in ganhou:
                    agg[1] += 1; agg[3] += total(valor, qtd)
                    continue
                agg[2] += 1; agg[4] += total_vencedor
                rival = v[0] or ''
                if mes >= self.mes_rivais:
                    chave = rival or PESSOA_FISICA
                    self.rivais[cnpj][chave] += 1
                    self.valor_rival[cnpj][chave] += total_vencedor
                self.seq += 1
                registro = (dia, self.seq, [dia, controle, num, desc, unid, qtd, round(valor, 4), posicao, rival,
                                            self.nomes.get(rival, PESSOA_FISICA) if rival else PESSOA_FISICA, round(v[2], 4), uasg])
                h = self.derrotas[cnpj]
                if len(h) < MAX_DERROTAS:
                    heapq.heappush(h, registro)
                elif registro[:2] > h[0][:2]:
                    heapq.heapreplace(h, registro)
        self.recibo.append({'mes': mes_rotulo, 'linhas': linhas, 'itens': len(propostas), 'sem_vencedor': sem_vencedor})

    def empresas(self):
        for cnpj, meses in self.meses.items():
            m = [[mes, a[0], a[1], a[2], round(a[3]), round(a[4])] for mes, a in sorted(meses.items())]
            r = [[k if k != PESSOA_FISICA else '', self.nomes.get(k, PESSOA_FISICA) if k != PESSOA_FISICA else PESSOA_FISICA,
                  n, round(self.valor_rival[cnpj][k])] for k, n in self.rivais[cnpj].most_common(MAX_RIVAIS)]
            d = [x[2] for x in sorted(self.derrotas[cnpj], key=lambda x: x[:2], reverse=True)]
            yield cnpj, {'n': self.nomes.get(cnpj, ''), 'm': m, 'r': r, 'd': d}


def mes_do_arquivo(f: Path) -> str:
    m = re.search(r'(20\d\d)-(0[1-9]|1[0-2])', f.name)
    if not m:
        raise ValueError(f'mês não identificado no nome {f.name}')
    return m.group(0)


def chave(cnpj: str) -> str:
    return hashlib.sha256(cnpj.encode()).hexdigest()[:2]


def gravar(montador: Montador, saida: Path, de: str, ate: str) -> dict:
    saida.mkdir(parents=True, exist_ok=True)
    partes: dict[str, dict] = defaultdict(dict)
    total = Counter()
    for cnpj, e in montador.empresas():
        partes[chave(cnpj)][cnpj] = e
        total['empresas'] += 1
        for x in e['m']:
            total['itens'] += x[1]; total['vitorias'] += x[2]; total['derrotas'] += x[3]
    tamanhos = []
    for k in (f'{n:02x}' for n in range(256)):
        bruto = json.dumps(partes.get(k, {}), separators=(',', ':'), ensure_ascii=False).encode()
        comp = gzip.compress(bruto, compresslevel=9, mtime=0)
        if len(comp) > 3_500_000 or len(bruto) > 40_000_000:
            raise ValueError(f'parte {k} grande demais: {len(comp)} bytes')
        (saida / f'{k}.json.gz').write_bytes(comp)
        tamanhos.append(len(comp))
    meses_ok = [r for r in montador.recibo if r['linhas']]
    manifesto = {'v': 1, 'gerado_em': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                 'de': meses_ok[0]['mes'] if meses_ok else de, 'ate': meses_ok[-1]['mes'] if meses_ok else ate,
                 'meses_rivais': MESES_RIVAIS, 'max_derrotas': MAX_DERROTAS, 'partes': 256,
                 'total': dict(total), 'meses': montador.recibo, 'bytes': sum(tamanhos)}
    (saida / 'manifesto.json').write_text(json.dumps(manifesto, separators=(',', ':'), ensure_ascii=False))
    return manifesto


def conferir(manifesto: dict, minimo_empresas: int):
    meses = manifesto['meses']
    if not meses or manifesto['total'].get('empresas', 0) < minimo_empresas:
        raise ValueError(f"poucas empresas: {manifesto['total']}")
    vazios = [m['mes'] for m in meses[:-1] if not m['linhas']]
    if vazios:
        raise ValueError(f'meses sem dados: {vazios}')


def token_github() -> str:
    """Token OIDC assinado pelo GitHub para este workflow (precisa de permissions: id-token: write)."""
    import os
    url, tok = os.environ.get('ACTIONS_ID_TOKEN_REQUEST_URL'), os.environ.get('ACTIONS_ID_TOKEN_REQUEST_TOKEN')
    if not url or not tok:
        raise RuntimeError('sem token OIDC: rode no GitHub Actions com permissions id-token: write')
    req = urllib.request.Request(f'{url}&audience=licitaforce-derrotas', headers={'Authorization': f'bearer {tok}'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)['value']


def postar(url: str, corpo: dict, tentativas: int = 5, perfil: str = 'derrotas-carga') -> dict:
    dados = json.dumps(corpo).encode()
    for n in range(tentativas):
        req = urllib.request.Request(f'{url}/api/resultados?perfil={perfil}', data=dados, method='POST',
                                     headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {token_github()}', **UA})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            msg = e.read().decode('utf-8', 'replace')[:300]
            if e.code < 500 and e.code != 429:
                raise RuntimeError(f'carga recusada ({e.code}): {msg}')
            erro = f'{e.code}: {msg}'
        except Exception as e:
            erro = str(e)
        time.sleep(5 * (n + 1))
    raise RuntimeError(f'falha ao enviar: {erro}')


def enviar(saida: Path, url: str, versao: str):
    import base64
    manifesto = json.loads((saida / 'manifesto.json').read_text())
    for n in range(256):
        k = f'{n:02x}'
        r = postar(url, {'versao': versao, 'parte': k, 'dados': base64.b64encode((saida / f'{k}.json.gz').read_bytes()).decode()})
        if n % 32 == 0:
            print('enviada', k, r, flush=True)
    print('concluída', postar(url, {'versao': versao, 'concluir': True, 'manifesto': manifesto}), flush=True)


LOTE_RANKING_BYTES = 2_800_000  # base64 do lote abaixo do limite de corpo da Vercel (4,5 MB)


def postar_ranking(url: str, corpo: dict) -> dict:
    return postar(url, corpo, perfil='ranking-carga')


def enviar_ranking(banco: Path, url: str, versao: str):
    """Pergunta ao servidor quais compras mudaram (pelo hash) e manda só essas, em lotes."""
    import base64
    from ranking_itens import compras
    depois, total, enviadas = '', 0, 0
    while lista := compras(banco, depois, 2000):
        depois = lista[-1][0]
        total += len(lista)
        mudaram = set(postar_ranking(url, {'versao': versao, 'conferir': [[c, h] for c, h, _ in lista]})['mudaram'])
        lote, tamanho = [], 0
        for c, h, gz in lista:
            if c not in mudaram:
                continue
            b = base64.b64encode(gz).decode()
            if lote and tamanho + len(b) > LOTE_RANKING_BYTES:
                postar_ranking(url, {'versao': versao, 'gravar': lote}); enviadas += len(lote); lote, tamanho = [], 0
            lote.append([c, h, b]); tamanho += len(b) + 40
        if lote:
            postar_ranking(url, {'versao': versao, 'gravar': lote}); enviadas += len(lote)
        print(f'ranking: {total} compras conferidas, {enviadas} enviadas', flush=True)
    print(json.dumps({'ranking': {'compras': total, 'enviadas': enviadas}}), flush=True)


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument('acao', choices=['montar', 'enviar', 'enviar-ranking'])
    p.add_argument('saida', type=Path)
    p.add_argument('--de', default='2022-01')
    p.add_argument('--ate', default=date.today().strftime('%Y-%m'))
    p.add_argument('--pasta', type=Path, default=Path('/tmp/propostas'))
    p.add_argument('--arquivos', nargs='*', type=Path)
    p.add_argument('--minimo-empresas', type=int, default=20000)
    p.add_argument('--url', default='https://licitaforce.com.br')
    p.add_argument('--pausa', type=float, default=20.0, help='segundos entre um mês e outro')
    p.add_argument('--versao', default=datetime.now(timezone.utc).strftime('%Y%m%d') + '-0')
    p.add_argument('--ranking', type=Path, help='SQLite onde guardar também o ranking de cada item')
    a = p.parse_args(argv)
    if a.acao == 'enviar-ranking':
        if not re.fullmatch(r'\d{8}-\d{1,14}', a.versao):
            raise ValueError('versão inválida')
        return enviar_ranking(a.saida, a.url.rstrip('/'), a.versao)
    ranking = None
    if a.ranking:
        from ranking_itens import Ranking
        ranking = Ranking(a.ranking)
    if a.acao == 'enviar':
        if not re.fullmatch(r'\d{8}-\d{1,14}', a.versao):
            raise ValueError('versão inválida')
        return enviar(a.saida, a.url.rstrip('/'), a.versao)
    if a.arquivos:
        lista = [(mes_do_arquivo(f), f) for f in a.arquivos]
        ate = max(m for m, _ in lista)
        mont = Montador(ate)
        for mes, f in sorted(lista):
            mont.ler(f, mes)
            if ranking:
                ranking.ler(f, mes)
        man = gravar(mont, a.saida, min(m for m, _ in lista), ate)
    else:
        a.pasta.mkdir(parents=True, exist_ok=True)
        mont = Montador(a.ate)
        for mes in meses_entre(a.de, a.ate):
            t = time.time()
            if mes != a.de:
                time.sleep(a.pausa)  # o servidor do governo bloqueia por alguns minutos quem baixa muitos meses seguidos
            arq = baixar(mes, a.pasta)
            if arq is None:
                mont.recibo.append({'mes': mes, 'linhas': 0, 'itens': 0, 'sem_vencedor': 0})
                print(mes, 'ainda sem arquivo', flush=True)
                continue
            mont.ler(arq, mes)
            if ranking:
                ranking.ler(arq, mes)
            arq.unlink()
            print(mes, mont.recibo[-1], f'{time.time() - t:.0f}s', flush=True)
        man = gravar(mont, a.saida, a.de, a.ate)
        conferir(man, a.minimo_empresas)
    if ranking:
        man['ranking'] = ranking.fechar()
    print(json.dumps({k: man[k] for k in ('de', 'ate', 'total', 'bytes', 'ranking') if k in man}, ensure_ascii=False))
    return man


if __name__ == '__main__':
    main(sys.argv[1:])
