"""Preparação das fotos para o relatório (.docx): rotação, cores, tamanho e JPEG.

O tamanho de cada foto depende de quantas fotos o relatório tem. O arquivo precisa ficar pequeno por dois
motivos: a planilha (Apps Script) não recebe respostas acima de 50 MB (e a resposta vai em base64, +1/3)
e desiste em ~60 s; depois dos primeiros 6 MB, a URL do Lambda envia a resposta a só 2 MB/s. Com 16 MB
de fotos, um relatório de 250 serviços leva uns 9 s só para chegar à planilha.
"""

from __future__ import annotations

from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError

KB = 1024
MB = 1024 * KB
ORCAMENTO_TOTAL = 16 * MB  # soma de todas as fotos do relatório
MAXIMO_POR_FOTO = 220 * KB
MINIMO_POR_FOTO = 32 * KB  # abaixo disso a foto fica ruim de ver; com mais de 500 fotos o relatório passa dos 16 MB
FOLGA = 1.3  # foto acima de 1,3 × o orçamento é codificada de novo, com qualidade menor
QUALIDADE_MINIMA = 55
Image.MAX_IMAGE_PIXELS = 250_000_000  # celulares com câmera de 200 MP


class ErroFoto(Exception):
    """Problema com uma foto; a mensagem (começando em minúscula) diz o motivo, em português."""


def orcamento_por_foto(quantidade_de_fotos: int) -> int:
    """Bytes que cada foto pode ocupar no relatório: 16 MB divididos entre as fotos, de 32 KB a 220 KB."""
    if quantidade_de_fotos <= 0:
        return MAXIMO_POR_FOTO
    return max(MINIMO_POR_FOTO, min(MAXIMO_POR_FOTO, ORCAMENTO_TOTAL // quantidade_de_fotos))


def lado_e_qualidade(orcamento: int) -> tuple[int, int]:
    """Lado maior (px) e qualidade JPEG para caber no orçamento de uma foto."""
    kb = orcamento / KB
    if kb >= 180:
        lado = 1400
    elif kb >= 120:
        lado = 1200
    elif kb >= 85:
        lado = 1000
    elif kb >= 60:
        lado = 860
    elif kb >= 45:
        lado = 760
    else:
        lado = 680  # 250 serviços (500 fotos): ~150 dpi na caixa da foto, ainda boa de ver
    qualidade = 80 if kb >= 120 else 76 if kb >= 85 else 72 if kb >= 45 else 68
    return lado, qualidade


def preparar_foto(dados: bytes, orcamento: int = MAXIMO_POR_FOTO) -> bytes:
    """Devolve a foto em JPEG, de pé, em RGB e reduzida para o orçamento (bytes) de cada foto."""
    lado, qualidade = lado_e_qualidade(orcamento)
    try:
        imagem = Image.open(BytesIO(dados))
        # Decodifica o JPEG já reduzido (1/2, 1/4 ou 1/8): bem mais rápido com fotos grandes.
        imagem.draft("RGB", _tamanho_reduzido(imagem.size, lado))
        imagem.load()
        imagem = _corrigir_rotacao(imagem)
        imagem = _para_rgb(imagem)
        imagem.thumbnail((lado, lado), Image.Resampling.LANCZOS)
        jpeg = _salvar(imagem, qualidade)
        if len(jpeg) > FOLGA * orcamento:
            jpeg = _salvar(imagem, max(QUALIDADE_MINIMA, qualidade - 12))
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError) as erro:
        raise ErroFoto("o arquivo não é uma foto válida") from erro
    return jpeg


def _tamanho_reduzido(tamanho: tuple[int, int], lado: int) -> tuple[int, int]:
    """Tamanho com o lado maior igual a `lado`, mantendo a proporção (nunca aumenta)."""
    largura, altura = tamanho
    escala = min(1.0, lado / max(largura, altura, 1))
    return max(1, round(largura * escala)), max(1, round(altura * escala))


def _salvar(imagem: Image.Image, qualidade: int) -> bytes:
    saida = BytesIO()
    imagem.save(saida, "JPEG", quality=qualidade, optimize=True)
    return saida.getvalue()


def _corrigir_rotacao(imagem: Image.Image) -> Image.Image:
    """Aplica a rotação gravada pelo celular (EXIF), senão a foto pode sair deitada."""
    try:
        return ImageOps.exif_transpose(imagem)
    except Exception:  # EXIF corrompido: usa a foto como está
        return imagem


def _para_rgb(imagem: Image.Image) -> Image.Image:
    if imagem.mode == "RGB":
        return imagem
    if imagem.mode in ("RGBA", "LA", "PA") or "transparency" in imagem.info:
        com_transparencia = imagem.convert("RGBA")
        fundo = Image.new("RGB", com_transparencia.size, "white")
        fundo.paste(com_transparencia, mask=com_transparencia.getchannel("A"))
        return fundo
    return imagem.convert("RGB")
