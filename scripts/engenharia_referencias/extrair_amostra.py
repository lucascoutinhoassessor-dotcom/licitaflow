"""Listar ou copiar um membro .xlsx ou .pdf de fonte oficial local, usando libarchive do sistema."""
import ctypes as C
from ctypes.util import find_library
from pathlib import Path
import argparse
import sys

MAX = 50*1024*1024
parser=argparse.ArgumentParser()
parser.add_argument('pacote',type=Path)
parser.add_argument('--membro')
parser.add_argument('--destino',type=Path)
a=parser.parse_args()
if not 0<a.pacote.stat().st_size<=MAX or bool(a.membro)!=bool(a.destino):
    parser.error('pacote acima do limite ou argumentos incompletos')
lib=C.CDLL(find_library('archive'))
def f(name,ret,args):
    v=getattr(lib,name);v.restype=ret;v.argtypes=args;return v
P=C.c_void_p; B=C.c_char_p; I=C.c_int; Z=C.c_size_t
new=f('archive_read_new',P,[])
enable=f('archive_read_support_format_7zip',I,[P])
abrir=f('archive_read_open_filename',I,[P,B,Z])
le=f('archive_read_next_header',I,[P,C.POINTER(P)])
nome=f('archive_entry_pathname',B,[P])
tamanho=f('archive_entry_size',C.c_int64,[P])
tipo=f('archive_entry_filetype',I,[P])
ler=f('archive_read_data',C.c_ssize_t,[P,P,Z])
fechar=f('archive_read_free',I,[P])
ctx=new()
count=0
buf=C.create_string_buffer(65536)
try:
    if enable(ctx)!=0 or abrir(ctx,bytes(a.pacote),16384)!=0: raise ValueError('arquivo 7z inválido')
    while count<2000:
        e=P()
        s=le(ctx,C.byref(e))
        if s==1: break
        if s!=0: raise ValueError('cabeçalho 7z inválido')
        label=nome(e).decode('utf-8',errors='strict')
        size=tamanho(e)
        count+=1
        if not a.membro: print(f'{size}\t{label}')
        if label==a.membro:
            if tipo(e)!=0o100000 or not (0<size<=MAX) or not label.lower().endswith(('.xlsx','.pdf')):
                raise ValueError('membro não regular ou de tipo não aceito ou grande demais')
            if a.destino.exists():
                raise ValueError('destino existe; não sobrescrito')
            packed=bytearray()
            while n:=ler(ctx,buf,len(buf)):
                if n<0 or len(packed)+n>size: raise ValueError('saída inválida')
                packed.extend(buf.raw[:n])
            if len(packed)!=size: raise ValueError('tamanho não confere')
            with a.destino.open('xb') as o: o.write(packed)
            sys.exit(0)
    if a.membro: raise ValueError('membro não encontrado')
finally:
    fechar(ctx)
