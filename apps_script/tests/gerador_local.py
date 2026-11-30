"""Gerador de verdade (relatorio/servidor.py) para o teste de ponta a ponta do Apps Script.

As fotos são falsas: cada ID do Drive vira uma foto inventada, em pé ou deitada, do tamanho das do app.
ID que começa com "sumiu" dá erro, como uma foto apagada do Drive.
Uso: CHAVE_GERADOR=... python gerador_local.py   (mostra "PORTA <n>")
"""

import io
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from PIL import Image
from werkzeug.serving import make_server

from relatorio import servidor
from relatorio.imagens import ErroFoto

MOTIVO_SUMIU = "foto não encontrada no Google Drive (apagada ou sem acesso)"


def foto_falsa(id_arquivo: str) -> bytes:
    semente = zlib.crc32(id_arquivo.encode("utf-8"))
    tamanho = (1200, 1600) if semente % 2 else (1600, 1200)  # em pé ou deitada, como as do app
    saida = io.BytesIO()
    Image.new("RGB", tamanho, (semente % 256, 90, 160)).save(saida, "JPEG", quality=80)
    return saida.getvalue()


def baixar(ids, preparar):
    return {i: ErroFoto(MOTIVO_SUMIU) if i.startswith("sumiu") else preparar(foto_falsa(i)) for i in ids}


app = servidor.criar_app(baixar=baixar)
servidor_http = make_server("127.0.0.1", 0, app)
print(f"PORTA {servidor_http.server_port}", flush=True)
servidor_http.serve_forever()
