"""Reconcile official archived records by homologation date. Never asserts nationwide coverage."""
import argparse,csv,hashlib,io,json,re,zipfile
from collections import Counter,defaultdict
from datetime import date,datetime
from decimal import Decimal
from pathlib import Path

UFS=set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split())
CONTROL=re.compile(r'([0-9]{14})-1-([0-9]{1,9})/([0-9]{4})')
INT=re.compile(r'[0-9]{1,10}')
MONEY=re.compile(r'[0-9]{1,18}(?:\.[0-9]{1,8})?')
TIME=re.compile(r'\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?')
IDS=('id_contratacao_pncp','numero_controle_PNCP_compra')
SEQ=('numero_item_pncp','sequencial_resultado')
STAMPS=('data_atualizacao_pncp','data_inclusao_pncp')
VALUE=('data_resultado_pncp','data_cancelamento_pncp','situacao_compra_item_resultado_id',
       'unidade_orgao_uf_sigla','valor_total_homologado','ordem_classificacao_srp',
       'indicador_subcontratacao','moeda_estrangeira_id')
FIELDS=set(IDS+SEQ+STAMPS+VALUE)

def identify(row):
    keys=set()
    for k in IDS:
        if row[k]:
            m=CONTROL.fullmatch(row[k])
            if not m or not int(m[2]): raise ValueError('invalid control')
            keys.add((m[1],int(m[2]),int(m[3])))
    seq=[row[k] for k in SEQ]
    if len(keys)!=1 or not all(INT.fullmatch(v) and int(v)>0 for v in seq): raise ValueError('invalid identity')
    return (*keys.pop(),*(int(v) for v in seq))

def rows(path):
    with zipfile.ZipFile(path) as z:
        csvs=[x for x in z.infolist() if not x.is_dir()]
        if len(csvs)!=1 or csvs[0].file_size>400_000_000: raise ValueError('invalid archive shape')
        with io.TextIOWrapper(z.open(csvs[0]),encoding='utf-8-sig',newline='') as fp:
            reader=csv.DictReader(fp,delimiter=';')
            names=reader.fieldnames or []
            if not FIELDS.issubset(names) or len(set(names))!=len(names): raise ValueError('unexpected CSV columns')
            for row in reader:
                if None in row or any(row[k] is None for k in FIELDS): raise ValueError('invalid CSV row')
                yield {k:row[k].strip() for k in FIELDS}

def sem_srp_verificado(paths):
    if len(paths)>12: raise ValueError('purchase archive limit exceeded')
    dados={}; dimensoes={}; hashes=set(); total=0
    for path in map(Path,paths):
        with path.open('rb') as fp: digest=hashlib.file_digest(fp,'sha256').hexdigest()
        if digest in hashes: raise ValueError('duplicate purchase archive')
        hashes.add(digest)
        with zipfile.ZipFile(path) as z:
            csvs=[x for x in z.infolist() if not x.is_dir()]
            if len(csvs)!=1 or csvs[0].file_size>400_000_000: raise ValueError('invalid purchase archive')
            with io.TextIOWrapper(z.open(csvs[0]),encoding='utf-8-sig',newline='') as file:
                reader=csv.DictReader(file,delimiter=';')
                campos=('numero_controle_PNCP','srp','contratacao_excluida')
                if not set(campos).issubset(reader.fieldnames or []): raise ValueError('unknown purchase schema')
                for row in reader:
                    total+=1
                    if total>500_000: raise ValueError('local purchase job limit exceeded')
                    if None in row or any(row[k] is None for k in campos): raise ValueError('invalid purchase row')
                    m=CONTROL.fullmatch(row[campos[0]].strip())
                    if not m or not int(m[2]): continue
                    key=(m[1],int(m[2]),int(m[3]))
                    no_srp=row['contratacao_excluida'].strip().lower()=='false' and row['srp'].strip().lower()=='false'
                    dados[key]=dados.get(key,True) and no_srp
                    cnpj=row.get('orgao_entidade_cnpj','').strip()
                    e=row.get('orgao_entidade_esfera_id','').strip()
                    p=row.get('orgao_entidade_poder_id','').strip()
                    mnome=row.get('modalidade_nome','').strip()
                    campos_confirmados=(
                        cnpj if cnpj==key[0] else '',
                        e if e in ('F','E','M','D') else '',
                        p if p in ('E','J','L') else '',
                        mnome if len(mnome)<=100 else '',
                    ) if row['contratacao_excluida'].strip().lower()=='false' else ('','','','')
                    anterior=dimensoes.get(key)
                    dimensoes[key] = campos_confirmados if anterior is None else tuple(a if a==b else '' for a,b in zip(anterior,campos_confirmados))
    return {k for k,v in dados.items() if v},sorted(hashes),dimensoes

def reconcile(paths,start,end,compras=()):
    start,end=date.fromisoformat(start),date.fromisoformat(end)
    if not 0< len(paths)<=12 or not 0 <= (end-start).days <= 366*3: raise ValueError('invalid scope')
    no_srp, fontes_compras, dims = sem_srp_verificado(compras)
    best={}; invalid=set(); c=Counter(); refs=set()
    for path in map(Path,paths):
        with path.open('rb') as fp: digest=hashlib.file_digest(fp,'sha256').hexdigest()
        if digest in refs: raise ValueError('duplicate archive')
        refs.add(digest)
        for r in rows(path):
            c['input_rows']+=1
            if c['input_rows']>500_000: raise ValueError('local job limit exceeded')
            try: key=identify(r)
            except ValueError: c['invalid_identity']+=1; continue
            stamp=r[STAMPS[0]] or r[STAMPS[1]]
            try:
                if not TIME.fullmatch(stamp): raise ValueError('invalid time')
                ts=datetime.fromisoformat(stamp)
            except ValueError:
                invalid.add(key);continue
            payload=tuple(r[k] for k in VALUE); old=best.get(key)
            if old is not None: c['repeated_identity_rows']+=1
            if old is None or ts>old[0]: best[key]=(ts,payload,False)
            elif ts==old[0] and payload!=old[1]: best[key]=(*old[:2],True)
    c['ambiguous_revision']=len(invalid)
    c['latest_conflict']=sum(v[2] and k not in invalid for k,v in best.items())
    totals=defaultdict(Decimal); seen=Counter(); admitted=Counter(); controls=set(); valued_controls=set()
    days=defaultdict(Decimal); day_counts=Counter()
    por_dia_compras=defaultdict(set);por_dia_orgaos=defaultdict(set);por_dia_dim=defaultdict(lambda:defaultdict(Decimal))
    for key,(_,payload,conflict) in best.items():
        if conflict or key in invalid: continue
        actual,cancel,state,uf,amount,rank,sub,foreign=payload
        try:
            if len(actual)!=10 and not TIME.fullmatch(actual): raise ValueError('invalid result date')
            d=date.fromisoformat(actual[:10])
        except ValueError: c['invalid_result_date']+=1;continue
        if not start<=d<=end:continue
        c['latest_in_range']+=1
        if state=='2' or cancel: c['cancelled']+=1;continue
        if state!='1': c['unknown_status']+=1;continue
        c['observed_active']+=1
        controls.add(key[:3])
        region=uf if uf in UFS else 'SEM_UF_VERIFICADA'
        seen[region]+=1
        # Rank ausente só é aceito com a contratação oficial correspondente marcada sem SRP.
        if not rank:
            if key[:3] not in no_srp: c['missing_rank']+=1;continue
            c['rank_not_required_verified']+=1
        elif not INT.fullmatch(rank) or int(rank)!=1: c['not_confirmed_first_rank']+=1;continue
        if sub.lower()!='false' or foreign or not MONEY.fullmatch(amount): c['unverified_amount']+=1;continue
        if region=='SEM_UF_VERIFICADA': c['amount_without_verified_uf']+=1;continue
        val=Decimal(amount)
        totals[region]+=val;admitted[region]+=1;valued_controls.add(key[:3])
        dia=(str(d),region)
        days[dia]+=val;day_counts[dia]+=1
        por_dia_compras[dia].add(key[:3])
        org,esfera,poder,modalidade=dims.get(key[:3], ('','','',''))
        if org:por_dia_orgaos[dia].add(org)
        for eixo,classe in [('esfera',esfera),('poder',poder),('modalidade',modalidade)]:
            por_dia_dim[dia][(eixo,classe)]+=val
    ids_compras={c:i+1 for i,c in enumerate(sorted(valued_controls))}
    ids_orgaos={org:i+1 for i,org in enumerate(sorted({o for lista in por_dia_orgaos.values() for o in lista}))}
    return {'scope':'supplied SEGES archival files only; subtotals exclude unknown rank and geography',
            'national_coverage_proved':False,'date_basis':'data_resultado_pncp',
            'count_basis':'distinct purchase controls with active item outcomes in this window (not purchases first homologated in it)',
            'observed_purchase_controls':len(controls),'purchase_controls_in_restricted_subtotal':len(valued_controls),
            'from':str(start),'to':str(end),'archives':sorted(refs),'purchase_archives':fontes_compras,'counts':dict(c),
            'days':[{'day':d,'uf':u,'amount':format(v,'f'),'outcomes':day_counts[(d,u)]} for (d,u),v in sorted(days.items())],
            'daily_indicators':[{'day':d,'uf':u,
                'compras':sorted(ids_compras[c] for c in por_dia_compras[(d,u)]),
                'orgaos':sorted(ids_orgaos[o] for o in por_dia_orgaos[(d,u)]),
                'eixos':{e:[{'id':n,'valor':format(x,'f')} for (k,n),x in sorted(por_dia_dim[(d,u)].items()) if k==e]
                    for e in ('esfera','poder','modalidade')}}
                for (d,u) in sorted(days)],
            'per_uf':{k:{'observed_active':seen[k],'included_in_restricted_subtotal':admitted[k],
              'restricted_subtotal_brl':format(totals[k],'f') if admitted[k] else None} for k in sorted(seen)}}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('start');p.add_argument('end');p.add_argument('archives',nargs='+');p.add_argument('--compra',action='append',default=[])
    args=p.parse_args()
    print(json.dumps(reconcile(args.archives,args.start,args.end,args.compra),ensure_ascii=False,indent=2,sort_keys=True))
