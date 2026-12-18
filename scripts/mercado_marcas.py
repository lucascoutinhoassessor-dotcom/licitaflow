"""Carga das marcas da Análise de mercado a partir do Painel de Preços (dados abertos do Compras.gov).

Uso:
  python3 scripts/mercado_marcas.py rodar [--minutos 300]   # o que a rotina agendada roda: consulta um lote e publica
  python3 scripts/mercado_marcas.py publicar                 # só remonta os arquivos a partir do que já foi consultado

Por que assim: a API de resultados usada no panorama (scripts/mercado_api.py) não traz a marca. A marca só existe no
Painel de Preços, que responde por código de PDM ou de item, nunca por período. Então a carga percorre os ~20 mil PDMs
de material (serviço não tem marca), um por consulta, em lotes que continuam de onde pararam.

- Guarda o que veio de cada PDM, já resumido por dia do resultado, UF e marca, em dados-mercado-marcas/ (fora do git;
  a rotina guarda essa pasta no cache do GitHub Actions). Cada nova consulta de um PDM substitui a anterior inteira.
- Ordem: PDMs nunca consultados; depois os que têm compras, a cada REFAZER_ATIVO dias; os vazios, a cada REFAZER_VAZIO.
- Só publica quando todos os PDMs já foram consultados ao menos uma vez (um ciclo incompleto daria contagem baixa):
  server/dados-mercado-historico/marcas/AAAA-MM.json.gz, um por mês já publicado no panorama.
- Sempre grava server/dados-mercado-historico/marcas/estado.json com o andamento, que a tela mostra enquanto a
  primeira passada não termina.

Cobertura: o Painel só tem as compras feitas pelo Compras.gov.br (federais e os estados e municípios que usam o
portal), e só os itens em que o fornecedor informou a marca.
"""
import argparse, gzip, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
LOJA = Path(os.environ.get('MERCADO_MARCAS_LOJA', RAIZ / 'dados-mercado-marcas'))
HISTORICO = RAIZ / 'server' / 'dados-mercado-historico'
SAIDA = HISTORICO / 'marcas'
PAINEL = 'https://dadosabertos.compras.gov.br/modulo-pesquisa-preco/1_consultarMaterial'
PDMS = 'https://dadosabertos.compras.gov.br/modulo-material/3_consultarPdmMaterial'
UA = {'User-Agent': 'LicitaForce carga publica/1', 'Accept': 'application/json'}
UFS = set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split())
BRT = timezone(timedelta(hours=-3))
DATA = re.compile(r'^\d{4}-\d{2}-\d{2}$')

REFAZER_ATIVO = 7       # dias entre consultas de um PDM com compras (resultados chegam com atraso)
REFAZER_VAZIO = 45      # dias entre consultas de um PDM sem nenhuma compra na janela
LISTA_PDMS_DIAS = 30    # a lista de PDMs do catálogo é renovada uma vez por mês
MESES_ANTES = 6         # a compra costuma ser publicada meses antes do resultado: a consulta começa antes da janela
PARALELO = 3
PAGINA = 500
MAX_PAGINAS = 400
BALDES = 64             # a loja é dividida em arquivos por código do PDM
MESES_ABERTOS = 2       # meses em que ainda chegam muitos resultados
PUBLICAR_ABERTOS = 7    # dias entre publicações dos meses abertos
PUBLICAR_TUDO = 30      # dias entre publicações de todos os meses (resultados atrasados nos meses fechados)

# Mesmas regras de server/mercado.js para descartar marca que não é marca.
NAO_MARCA = re.compile(r'^(?:0+|NULL|UNDEFINED|[-–—]+|N[./-]?A[.]?|N[./-]?D[.]?|N[ÃA]O (?:SE APLICA|INFORMAD[AO])|SEM MARCA)$')


def hoje_brt() -> date:
    return datetime.now(BRT).date()


def normalizar_marca(v) -> str:
    m = re.sub(r'\s+', ' ', v.strip()).upper() if isinstance(v, str) else ''
    return '' if not m or NAO_MARCA.match(m) or len(m) > 120 else m


def baixar_json(url: str, tentativas: int = 6, espera: float = 5.0):
    for n in range(tentativas):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if n == tentativas - 1:
                raise
            if e.code in (429, 503):  # a API pede calma: espera bem mais
                time.sleep(30 * (n + 1))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, ConnectionError):
            if n == tentativas - 1:
                raise
        time.sleep(espera * (n + 1))


def paginas(url_base: str, params: dict, baixar=baixar_json) -> list[dict]:
    """Todas as páginas. Erro se a API não responder ou se vier bem menos que o total anunciado."""
    todos, pagina, total = [], 1, None
    while True:
        d = baixar(f'{url_base}?{urllib.parse.urlencode({**params, "pagina": pagina, "tamanhoPagina": PAGINA})}')
        if d is None:
            return []
        if not isinstance(d, dict) or not isinstance(d.get('resultado'), list):
            raise ValueError(f'resposta inesperada na página {pagina}')
        total = d.get('totalRegistros', total)
        todos += d['resultado']
        if (d.get('paginasRestantes') or 0) <= 0 or not d['resultado']:
            break
        pagina += 1
        if pagina > MAX_PAGINAS:
            raise ValueError('páginas demais')
    # O Painel muda enquanto pagina; uma diferença pequena é normal, uma grande é resposta pela metade.
    if total and len(todos) < total * 0.98:
        raise ValueError(f'vieram {len(todos)} de {total} registros')
    return todos


# ---------------------------------------------------------------- loja local (cache do Actions)

def ler_json(p: Path, padrao):
    try:
        return json.loads(gzip.decompress(p.read_bytes()) if p.suffix == '.gz' else p.read_text('utf-8'))
    except (OSError, ValueError):
        return padrao


def gravar(p: Path, dados, gz: bool = False) -> bool:
    """Grava só se mudou. Devolve True quando gravou."""
    texto = json.dumps(dados, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode()
    bruto = gzip.compress(texto, compresslevel=9, mtime=0) if gz else texto + b'\n'
    if p.exists() and p.read_bytes() == bruto:
        return False
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + '.tmp')
    tmp.write_bytes(bruto)
    os.replace(tmp, p)
    return True


class Loja:
    """estado.json: {pdms: [códigos], pdms_em, consultas: {pdm: [data, linhas, início da janela]}};
    baldes/NN.json.gz: {pdm: linhas}. Cada linha: [dia, uf, marca, valor, resultados].
    Uma consulta só vale se a janela de datas em que foi feita cobre a atual: quando o panorama ganha meses mais antigos
    (ex.: 2024 e 2025 em 18/12/2026), as consultas voltam para a fila, senão esses meses sairiam com parte dos produtos."""

    def __init__(self, pasta: Path = LOJA):
        self.pasta = pasta
        e = ler_json(pasta / 'estado.json', {})
        self.pdms: list[int] = [int(x) for x in e.get('pdms', [])]
        self.pdms_em: str = e.get('pdms_em', '')
        self.consultas: dict[str, list] = e.get('consultas', {})
        self.janela: str = ''  # início das datas de compra da rodada atual (janela()[2])
        self.baldes: dict[int, dict] = {}
        self.sujos: set[int] = set()

    def balde(self, pdm: int) -> dict:
        return ler_ou_memoria(self, pdm % BALDES)

    def guardar_pdm(self, pdm: int, linhas: list, em: str) -> None:
        b = self.balde(pdm)
        if linhas:
            b[str(pdm)] = linhas
        else:
            b.pop(str(pdm), None)
        self.sujos.add(pdm % BALDES)
        self.consultas[str(pdm)] = [em, len(linhas), self.janela]

    def salvar(self) -> None:
        for b in sorted(self.sujos):
            gravar(self.pasta / 'baldes' / f'{b:02d}.json.gz', self.baldes[b], gz=True)
        self.sujos.clear()
        gravar(self.pasta / 'estado.json', {'pdms': self.pdms, 'pdms_em': self.pdms_em, 'consultas': self.consultas})

    def em_dia(self, pdm: int) -> list | None:
        """A consulta do PDM, se cobre a janela atual (começou nela ou antes). Janela que encolhe (o mês mais antigo
        sai todo mês) não reconsulta nada; janela que cresce para trás, sim."""
        c = self.consultas.get(str(pdm))
        return c if c and len(c) >= 3 and c[2] and c[2] <= self.janela else None

    def completa(self) -> bool:
        return bool(self.pdms) and all(self.em_dia(p) for p in self.pdms)


def ler_ou_memoria(loja: Loja, b: int) -> dict:
    if b not in loja.baldes:
        loja.baldes[b] = ler_json(loja.pasta / 'baldes' / f'{b:02d}.json.gz', {})
    return loja.baldes[b]


# ---------------------------------------------------------------- consulta

def lista_pdms(baixar=baixar_json) -> list[int]:
    return sorted({int(x['codigoPdm']) for x in paginas(PDMS, {}, baixar) if str(x.get('codigoPdm', '')).isdigit()})


def resumir_pdm(registros: list[dict], de: str, ate: str) -> list:
    """Registros do Painel → [dia, uf, marca, valor, resultados], só com marca, dia em [de, ate) e UF válida.
    Um item com mais de um registro (atualizações) conta uma vez por fornecedor, na versão mais recente."""
    ultimo: dict[tuple, dict] = {}
    for r in registros:
        k = (r.get('idCompraItem') or r.get('idItemCompra'), r.get('niFornecedor'))
        if not k[0]:
            continue
        ts = r.get('dataHoraAtualizacaoItem') or ''
        if k not in ultimo or ts > (ultimo[k].get('dataHoraAtualizacaoItem') or ''):
            ultimo[k] = r
    somas: dict[tuple, list] = {}
    for r in ultimo.values():
        dia = (r.get('dataResultado') or '')[:10]
        uf = r.get('estado') or ''
        marca = normalizar_marca(r.get('marca'))
        if not marca or not DATA.match(dia) or not (de <= dia < ate) or uf not in UFS:
            continue
        try:
            valor = Decimal(str(r.get('precoUnitario') or 0)) * Decimal(str(r.get('quantidade') or 0))
        except ArithmeticError:
            valor = Decimal(0)
        if valor < 0 or valor > Decimal(1_000_000_000):  # mesmo corte de valor absurdo do panorama
            valor = Decimal(0)
        s = somas.setdefault((dia, uf, marca), [Decimal(0), 0])
        s[0] += valor
        s[1] += 1
    return [[d, u, m, float(round(v, 2)), n] for (d, u, m), (v, n) in sorted(somas.items())]


def consultar_pdm(pdm: int, de_compra: str, ate_compra: str, de: str, ate: str, baixar=baixar_json) -> list:
    regs = paginas(PAINEL, {'tipo': 'codigoPdm', 'codigo': pdm, 'dataCompraInicio': de_compra, 'dataCompraFim': ate_compra}, baixar)
    return resumir_pdm(regs, de, ate)


def fila(loja: Loja, hoje: date) -> list[int]:
    """Nunca consultados primeiro; depois os vencidos, os com compras antes e os mais antigos antes."""
    nunca, vencidos = [], []
    for p in loja.pdms:
        c = loja.em_dia(p)
        if not c:
            nunca.append(p)
            continue
        dias = (hoje - date.fromisoformat(c[0])).days
        if dias >= (REFAZER_ATIVO if c[1] else REFAZER_VAZIO):
            vencidos.append((0 if c[1] else 1, c[0], p))
    return nunca + [p for *_, p in sorted(vencidos)]


# ---------------------------------------------------------------- publicação

def meses_publicados() -> list[str]:
    try:
        return sorted(m.group(1) for n in os.listdir(HISTORICO) if (m := re.match(r'^(\d{4}-\d{2})\.json\.gz$', n)))
    except OSError:
        return []


def janela(hoje: date) -> tuple[str, str, str]:
    """(primeiro dia da janela, hoje, início das datas de compra consultadas)."""
    meses = meses_publicados()
    ini = date.fromisoformat((meses[0] if meses else f'{hoje.year}-01') + '-01')
    n = ini.year * 12 + ini.month - 1 - MESES_ANTES
    return ini.isoformat(), hoje.isoformat(), date(n // 12, n % 12 + 1, 1).isoformat()


def montar_meses(linhas, meses: set[str]) -> dict[str, dict]:
    """Junta as linhas de todos os PDMs por mês: {mes: {nomes, dias: [{day, uf, m: [[i, valor, n]]}]}}."""
    por_mes: dict[str, dict[tuple, dict[str, list]]] = {}
    for dia, uf, marca, valor, n in linhas:
        if dia[:7] not in meses:
            continue
        s = por_mes.setdefault(dia[:7], {}).setdefault((dia, uf), {}).setdefault(marca, [Decimal(0), 0])
        s[0] += Decimal(str(valor))
        s[1] += n
    saida = {}
    for mes, dias in sorted(por_mes.items()):
        nomes = sorted({m for marcas in dias.values() for m in marcas})
        idx = {m: i for i, m in enumerate(nomes)}
        saida[mes] = {'versao': 1, 'mes': mes, 'nomes': nomes, 'dias': [
            {'day': d, 'uf': u, 'm': [[idx[m], float(round(v, 2)), n] for m, (v, n) in sorted(marcas.items())]}
            for (d, u), marcas in sorted(dias.items())]}
    return saida


def publicar(loja: Loja, hoje: date, forcar: bool = False) -> dict:
    """Grava os meses quando o ciclo está completo, com cadência para não inchar o repositório: mês que ainda não tem
    arquivo, na hora; os MESES_ABERTOS mais recentes, a cada PUBLICAR_ABERTOS dias; todos, a cada PUBLICAR_TUDO dias."""
    de, _, _ = janela(hoje)
    meses = meses_publicados()
    loja.janela = janela(hoje)[2]
    consultados = sum(1 for p in loja.pdms if loja.em_dia(p))
    antigo = ler_json(SAIDA / 'estado.json', {})
    dias_desde = lambda chave: (hoje - date.fromisoformat(antigo[chave])).days if antigo.get(chave) else 10**6
    gravados, tudo, abertos = [], False, False
    if loja.completa() and meses:
        tudo = forcar or dias_desde('publicado_tudo') >= PUBLICAR_TUDO
        abertos = forcar or dias_desde('publicado') >= PUBLICAR_ABERTOS
        escolhidos = {m for i, m in enumerate(meses) if tudo or not (SAIDA / f'{m}.json.gz').exists()
                      or (abertos and i >= len(meses) - MESES_ABERTOS)}
        if escolhidos:
            linhas = (l for b in range(BALDES) for ls in ler_ou_memoria(loja, b).values() for l in ls)
            for mes, dados in montar_meses(linhas, escolhidos).items():
                if gravar(SAIDA / f'{mes}.json.gz', dados, gz=True):
                    gravados.append(mes)
        for p in SAIDA.glob('*.json.gz'):  # mês que saiu da janela do panorama
            if p.name[:7] not in meses:
                p.unlink()
                gravados.append(p.name[:7])
    publicou = bool(gravados or tudo or abertos)
    estado = {'versao': 1, 'pdms': len(loja.pdms), 'consultados': consultados, 'completa': loja.completa(), 'de': de,
              'publicado': hoje.isoformat() if publicou else antigo.get('publicado'),
              'publicado_tudo': hoje.isoformat() if tudo else antigo.get('publicado_tudo')}
    gravar(SAIDA / 'estado.json', estado)
    return {**estado, 'gravados': gravados}


# ---------------------------------------------------------------- rodada

def rodar(minutos: float, hoje: date | None = None, baixar=baixar_json, loja: Loja | None = None) -> dict:
    hoje = hoje or hoje_brt()
    loja = loja or Loja()
    if not loja.pdms or not loja.pdms_em or (hoje - date.fromisoformat(loja.pdms_em)).days >= LISTA_PDMS_DIAS:
        try:
            novos = lista_pdms(baixar)
            if len(novos) > len(loja.pdms) * 0.9:  # lista pela metade não apaga PDMs já conhecidos
                loja.pdms, loja.pdms_em = sorted(set(novos) | set(loja.pdms)), hoje.isoformat()
        except Exception as e:
            print(f'lista de PDMs indisponível: {str(e)[:200]}', flush=True)
            if not loja.pdms:
                raise
    de, ate, de_compra = janela(hoje)
    loja.janela = de_compra
    pendentes = fila(loja, hoje)
    fim = time.time() + minutos * 60
    feitos = erros = registros = 0
    ultimo_salvo = time.time()
    print(f'{len(loja.pdms)} PDMs, {len(pendentes)} na fila, janela {de} a {ate}', flush=True)
    with ThreadPoolExecutor(PARALELO) as ex:
        it = iter(pendentes)
        rodando = {}
        def encher():
            while len(rodando) < PARALELO * 2 and time.time() < fim:
                p = next(it, None)
                if p is None:
                    return
                rodando[ex.submit(consultar_pdm, p, de_compra, ate, de, ate, baixar)] = p
        encher()
        while rodando:
            for f in as_completed(list(rodando)):
                p = rodando.pop(f)
                try:
                    linhas = f.result()
                    loja.guardar_pdm(p, linhas, hoje.isoformat())
                    feitos += 1
                    registros += sum(l[4] for l in linhas)
                except Exception as e:  # fica para a próxima rodada
                    erros += 1
                    print(f'PDM {p}: {str(e)[:160]}', flush=True)
                if (feitos + erros) % 500 == 0:
                    print(f'{feitos} consultados, {erros} erros, {registros} itens com marca', flush=True)
                if time.time() - ultimo_salvo > 600:
                    loja.salvar()
                    ultimo_salvo = time.time()
                encher()
                break
    loja.salvar()
    r = publicar(loja, hoje)
    return {**r, 'nesta_rodada': feitos, 'erros': erros, 'itens_com_marca': registros}


if __name__ == '__main__':
    a = argparse.ArgumentParser()
    a.add_argument('acao', choices=['rodar', 'publicar'])
    a.add_argument('--minutos', type=float, default=300)
    a.add_argument('--forcar', action='store_true', help='publicar: grava todos os meses agora')
    x = a.parse_args()
    if x.acao == 'rodar':
        print(json.dumps(rodar(x.minutos), ensure_ascii=False))
    else:
        print(json.dumps(publicar(Loja(), hoje_brt(), x.forcar), ensure_ascii=False))
