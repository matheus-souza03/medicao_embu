import io

import pytest
from PIL import Image, JpegImagePlugin

from relatorio import imagens
from relatorio.imagens import KB, MB, ErroFoto, lado_e_qualidade, orcamento_por_foto, preparar_foto


def abrir(dados: bytes) -> Image.Image:
    return Image.open(io.BytesIO(dados))


def jpeg(largura: int, altura: int, cor="red", exif=None, ruido: bool = False) -> bytes:
    imagem = Image.effect_noise((largura, altura), 90).convert("RGB") if ruido else Image.new("RGB", (largura, altura), cor)
    saida = io.BytesIO()
    imagem.save(saida, "JPEG", quality=92, **({"exif": exif} if exif else {}))
    return saida.getvalue()


@pytest.mark.parametrize(
    "fotos, esperado",
    [
        (0, 220 * KB),
        (1, 220 * KB),
        (50, 220 * KB),  # 16 MB / 50 = 328 KB, mas o máximo é 220 KB
        (100, 16 * MB // 100),  # ~164 KB
        (200, 16 * MB // 200),  # ~82 KB
        (500, 16 * MB // 500),  # ~33 KB (250 serviços)
        (546, 32 * KB),  # 16 MB / 546 = 30 KB: fica no mínimo de 32 KB
        (1200, 32 * KB),
    ],
)
def test_orcamento_por_foto(fotos, esperado):
    assert orcamento_por_foto(fotos) == esperado


@pytest.mark.parametrize(
    "kb, lado, qualidade",
    [
        (220, 1400, 80),
        (180, 1400, 80),
        (179.9, 1200, 80),
        (120, 1200, 80),
        (119.9, 1000, 76),
        (85, 1000, 76),
        (84.9, 860, 72),
        (60, 860, 72),
        (59.9, 760, 72),
        (45, 760, 72),
        (44.9, 680, 68),
        (32, 680, 68),
    ],
)
def test_lado_e_qualidade_pelo_orcamento(kb, lado, qualidade):
    assert lado_e_qualidade(round(kb * KB)) == (lado, qualidade)


def test_reduz_mantendo_a_proporcao():
    foto = abrir(preparar_foto(jpeg(3000, 4000), orcamento=220 * KB))
    assert foto.format == "JPEG" and foto.mode == "RGB"
    assert foto.size == (1050, 1400)


def test_com_muitas_fotos_o_lado_e_menor():
    foto = abrir(preparar_foto(jpeg(1600, 1200), orcamento=orcamento_por_foto(500)))
    assert foto.size == (680, 510)


def test_foto_pequena_nao_aumenta():
    assert abrir(preparar_foto(jpeg(300, 400))).size == (300, 400)


def test_aplica_a_rotacao_do_celular():
    exif = Image.Exif()
    exif[0x0112] = 6  # orientação: girar 90°
    foto = abrir(preparar_foto(jpeg(400, 300, exif=exif)))
    assert foto.size == (300, 400)
    assert foto.getexif().get(0x0112) in (None, 1)  # a foto já sai de pé, sem pedir rotação ao leitor


def test_png_transparente_vira_jpeg_com_fundo_branco():
    original = io.BytesIO()
    Image.new("RGBA", (100, 100), (0, 0, 0, 0)).save(original, "PNG")
    foto = abrir(preparar_foto(original.getvalue()))
    assert foto.format == "JPEG" and foto.mode == "RGB"
    assert foto.getpixel((50, 50))[0] > 240


def test_cmyk_vira_rgb():
    original = io.BytesIO()
    Image.new("CMYK", (200, 100), (0, 255, 255, 0)).save(original, "JPEG")
    assert abrir(preparar_foto(original.getvalue())).mode == "RGB"


@pytest.mark.parametrize("dados", [b"%PDF-1.4 isto nao e uma foto", b"", jpeg(800, 600)[:500]])
def test_arquivo_que_nao_e_foto(dados):
    with pytest.raises(ErroFoto, match="o arquivo não é uma foto válida"):
        preparar_foto(dados)


def test_foto_acima_da_folga_e_codificada_de_novo_com_qualidade_menor(monkeypatch):
    qualidades = []
    salvar = imagens._salvar

    def salvar_anotando(imagem, qualidade):
        qualidades.append(qualidade)
        return salvar(imagem, qualidade)

    monkeypatch.setattr(imagens, "_salvar", salvar_anotando)
    # Ruído puro comprime mal: passa de 1,3 × 45 KB com qualidade 72.
    preparar_foto(jpeg(1600, 1200, ruido=True), orcamento=45 * KB)
    assert qualidades == [72, 60]

    qualidades.clear()
    preparar_foto(jpeg(1600, 1200), orcamento=45 * KB)  # cor lisa: cabe de primeira
    assert qualidades == [72]


def test_qualidade_nunca_fica_abaixo_de_55(monkeypatch):
    qualidades = []
    monkeypatch.setattr(imagens, "lado_e_qualidade", lambda _orcamento: (760, 60))
    salvar = imagens._salvar
    monkeypatch.setattr(imagens, "_salvar", lambda imagem, q: qualidades.append(q) or salvar(imagem, q))
    preparar_foto(jpeg(1600, 1200, ruido=True), orcamento=45 * KB)
    assert qualidades == [60, 55]


def test_decodifica_reduzida(monkeypatch):
    """Fotos grandes são decodificadas já reduzidas (draft): bem mais rápido."""
    original = JpegImagePlugin.JpegImageFile.draft
    pedidos = []

    def draft_anotando(self, modo, tamanho):
        pedidos.append(tamanho)
        return original(self, modo, tamanho)

    monkeypatch.setattr(JpegImagePlugin.JpegImageFile, "draft", draft_anotando)
    foto = abrir(preparar_foto(jpeg(3200, 2400), orcamento=orcamento_por_foto(500)))
    assert pedidos == [(680, 510)]  # no tamanho final, com a proporção da foto (decodifica a 1/4)
    assert foto.size == (680, 510)
