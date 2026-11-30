"""Relatório de exemplo (.docx), com fotos falsas e dados inventados, para conferir o visual sem o Google.

    python -m relatorio.amostra saida/amostra.docx
    python -m relatorio.amostra saida/grande.docx --servicos 250     (mede o tempo e o tamanho)

Grava também o saldo de materiais, ao lado ("amostra - saldo de materiais.docx").

A amostra tem fotos em pé e deitadas, uma foto que falta, serviços com mais de uma foto de antes ou de
depois (página das fotos a mais), endereço longo, serviço sem material, serviço com muitos materiais (as
fotos diminuem), outro com mais materiais do que cabem numa página (continuação), quantidade em branco,
metros com casas decimais e saldo positivo, zero e negativo.
"""

from __future__ import annotations

import argparse
import random
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps

from . import imagens
from .imagens import ErroFoto
from .documento import PASTA_RECURSOS
from .pedido import ler_pedido
from .principal import RAIZ, Preparar, caminho_do_saldo, montar_relatorio

# Fotos do app: lado maior 1600 px, JPEG 0,8 (app_campo/fotos.js).
LADO_DO_APP = 1600
QUALIDADE_DO_APP = 80
# Textura que deixa o JPEG do tamanho de uma foto de rua de verdade: ~55 KB reduzida a 600 px (a média
# medida nas fotos reais de Quissamã) e ~300 KB com 1600 px.
FORCA_DA_TEXTURA = 0.38
ESCALAS_DA_TEXTURA = (2, 3, 5, 9)
MOTIVO_DA_FALTA = "foto não encontrada no Google Drive (apagada ou sem acesso)"


def foto_falsa(rotulo: str, largura: int, altura: int, semente: int = 0) -> bytes:
    """Uma "foto" de rua com poste, em JPEG como o app manda, com o rótulo escrito em cima."""
    sorteio = random.Random(semente)
    imagem = Image.new("RGB", (largura, altura), (105, 102, 96))
    horizonte = int(altura * sorteio.uniform(0.55, 0.7))
    ceu_alto = (sorteio.randint(70, 130), sorteio.randint(130, 180), sorteio.randint(200, 235))
    ceu = ImageOps.colorize(Image.linear_gradient("L").resize((largura, horizonte)), ceu_alto, (235, 235, 235))
    imagem.paste(ceu, (0, 0))
    desenho = ImageDraw.Draw(imagem)
    x = 0
    while x < largura:  # casas e muros
        frente = sorteio.randint(largura // 7, largura // 3)
        alto = sorteio.randint(altura // 12, altura // 4)
        cor = (sorteio.randint(150, 240), sorteio.randint(140, 225), sorteio.randint(120, 210))
        desenho.rectangle([x, horizonte - alto, x + frente, horizonte], fill=cor)
        for janela in range(x + frente // 6, x + frente - frente // 4, max(frente // 3, 1)):
            desenho.rectangle([janela, horizonte - alto * 3 // 4, janela + frente // 7, horizonte - alto // 3], fill=(60, 70, 80))
        x += frente
    poste = int(largura * sorteio.uniform(0.3, 0.7))
    grossura = max(largura // 90, 4)
    desenho.rectangle([poste - grossura, int(altura * 0.12), poste + grossura, int(altura * 0.92)], fill=(72, 72, 74))
    ponta = (poste + int(largura * 0.2), int(altura * 0.1))
    desenho.line([(poste, int(altura * 0.16)), ponta], fill=(72, 72, 74), width=grossura)
    desenho.ellipse([ponta[0] - largura // 20, ponta[1] - 8, ponta[0] + largura // 20, ponta[1] + largura // 30], fill=(250, 226, 150))
    imagem = ImageChops.add(imagem, _textura(largura, altura), offset=-128)

    desenho = ImageDraw.Draw(imagem)
    fonte = ImageFont.truetype(str(PASTA_RECURSOS / "fontes" / "Barlow-SemiBold.ttf"), size=max(altura // 16, 12))
    margem = altura // 40
    caixa = desenho.textbbox((margem * 2, margem * 2), rotulo, font=fonte)
    desenho.rectangle([caixa[0] - margem, caixa[1] - margem, caixa[2] + margem, caixa[3] + margem], fill=(255, 255, 255))
    desenho.text((margem * 2, margem * 2), rotulo, font=fonte, fill=(15, 37, 34))
    saida = BytesIO()
    imagem.save(saida, "JPEG", quality=QUALIDADE_DO_APP)
    return saida.getvalue()


def _textura(largura: int, altura: int) -> Image.Image:
    """Manchas claras e escuras de vários tamanhos (em torno de 128), como o detalhe de uma foto.

    Ruído fino demais some quando a foto é reduzida; por isso as camadas vão de 2 a 9 px.
    """
    camadas = [
        Image.effect_noise((max(largura // e, 1), max(altura // e, 1)), 80).resize((largura, altura), Image.Resampling.BICUBIC)
        for e in ESCALAS_DA_TEXTURA
    ]
    media = camadas[0]
    for numero, camada in enumerate(camadas[1:], start=2):
        media = Image.blend(media, camada, 1 / numero)
    forca = FORCA_DA_TEXTURA
    tons = media.point(lambda v: max(0, min(255, round(128 + (v - 128) * forca))))
    return Image.merge("RGB", (tons, tons, tons))


def _tamanho(em_pe: bool, lado: int) -> tuple[int, int]:
    curto = lado * 3 // 4
    return (curto, lado) if em_pe else (lado, curto)


def _servico(linha, endereco, data, materiais, antes="em pé", depois="em pé") -> dict:
    """antes/depois: "em pé", "deitada" ou "falta" (a foto não está no Drive); com mais de uma foto, uma tupla."""
    # O ID inventado diz como é a foto (só letras sem acento, como os IDs do Drive).
    sufixo = {"em pé": "empe", "deitada": "deitada", "falta": "falta"}

    def ids(momento: str, fotos) -> list[str]:
        fotos = (fotos,) if isinstance(fotos, str) else fotos
        return [f"amostra-{linha}-{momento}{n}-{sufixo[tipo]}" for n, tipo in enumerate(fotos, start=1)]

    return {
        "linha": linha,
        "endereco": endereco,
        "data": data,
        "fotos_antes": ids("antes", antes),
        "fotos_depois": ids("depois", depois),
        "materiais": [{"nome": n, "quantidade": q, "unidade": u} for n, q, u in materiais],
    }


def pedido_de_exemplo() -> dict:
    """O corpo de um pedido (como a planilha manda), com um serviço para cada caso do design."""
    servicos = [
        _servico(2, "Rua Barão de Vila Franca, 120 — Centro", "03/11/2026", [
            ("Lâmpada vapor de sódio 70W", 1, "un"),
            ("Reator para lâmpada vapor de sódio 70W/220V", 1, "un"),
            ("Relé fotoelétrico com capacidade de 1000W", 1, "un"),
            ("Base para relé fotocélula", 1, "un"),
        ], antes=("em pé", "deitada"), depois=("em pé", "deitada", "em pé")),
        _servico(3, "Avenida Vereador Benedito Antunes Pereira, 1.450 — Jardim Campestre", "04/11/2026", [
            ("Cabo de cobre PP 2 x 2,5 mm²", 12.5, "m"),
            ("Conector Perfurante", 4, "un"),
            ("Fita isolante", 1, "rl"),
        ], antes="deitada", depois="deitada"),
        _servico(4, "Rua das Palmeiras, s/n — Cipó", "05/11/2026", [
            ("Lâmpada LED 58W", 1, "un"),
            ("Luminária LED 58W", 1, "un"),
        ], depois="falta"),
        _servico(
            5,
            "Estrada Municipal Engenheiro Marcílio Fernandes de Albuquerque Cavalcanti Neto, 2.875 — "
            "Jardim Santa Tereza do Vale Verde",
            "10/11/2026",
            [("Cabo de alumínio isolado 25 mm² – duplex", 30.75, "m"),
             ("Armação secundária pesada com um estribo e isolador roldana", 2, "un")],
            antes="deitada",
        ),
        _servico(6, "Rua Doutor Lauro Vieira, 87 — Vila Louro", "12/11/2026", [
            ("Lâmpada vapor metálico 250W/220V", None, "un"),
            ("Reator para lâmpada vapor metálico 250W", 1, "un"),
            ("Cabo de cobre PP 2 x 2,5 mm²", 45, "m"),
            ("Luminária LED 58W", 1, "un"),
            ("Conector Perfurante", 6, "un"),
            ("Fita isolante", 1, "rl"),
            ("Chave magnética de comando em grupo 2 x 100A", 1, "un"),
            ("Base para relé fotocélula", 1, "un"),
            ("Relé fotoelétrico com capacidade de 1000W", 2, "un"),
            ("Armação secundária pesada com um estribo e isolador roldana", 1, "un"),
        ]),
        _servico(7, "Travessa São Judas Tadeu, 9 — Santa Júlia", "18/11/2026", [], antes="deitada", depois="deitada"),
        _servico(8, "Praça da Matriz, 1 — Centro", "22/11/2026", [
            ("Lâmpada vapor de sódio 150W", 2, "un"),
            ("Reator para lâmpada vapor de sódio 150W/220V", 2, "un"),
            ("Cabo de cobre PP 2 x 2,5 mm²", 62.4, "m"),
            ("Luminária LED 58W", 2, "un"),
            ("Conector Perfurante", 8, "un"),
            ("Fita isolante", 2, "rl"),
            ("Chave magnética de comando em grupo 2 x 100A", 1, "un"),
            ("Base para relé fotocélula", 2, "un"),
            ("Relé fotoelétrico com capacidade de 1000W", 2, "un"),
            ("Armação secundária pesada com um estribo e isolador roldana", 2, "un"),
            ("Braço para iluminação pública 1,5 m", 2, "un"),
            ("Parafuso de cabeça abaulada 16 x 150 mm", 4, "un"),
            ("Cinta para poste circular 200 mm", 2, "un"),
            ("Eletroduto de PVC 3/4\"", 3, "m"),
        ], antes=("deitada", "em pé")),
    ]
    saldo = [
        ("Reator para lâmpada vapor de sódio 70W/220V", "un", 104, 1),
        ("Lâmpada vapor de sódio 70W", "un", 120, 1),
        ("Conector Perfurante", "un", 100, 18),
        ("Cabo de cobre PP 2 x 2,5 mm²", "m", 400, 119.9),
        ("Relé fotoelétrico com capacidade de 1000W", "un", 240, 5),
        ("Lâmpada LED 58W", "un", 1, 1),
        ("Luminária LED 58W", "un", 2, 4),
        ("Cabo de alumínio isolado 25 mm² – duplex", "m", 4200, 30.75),
        ("Fita isolante", "rl", 10, 4),
        ("Armação secundária pesada com um estribo e isolador roldana", "un", 20, 5),
        ("Chave magnética de comando em grupo 2 x 100A", "un", 2, 2),
        ("Base para relé fotocélula", "un", 60, 4),
    ]
    return {
        "nome_arquivo": "Relatório fotográfico 03-11-2026 a 22-11-2026",
        "cidade": "Embu-Guaçu – SP",
        "periodo": {"inicio": "03/11/2026", "fim": "22/11/2026"},
        "servicos": servicos,
        "saldo": [
            {"material": m, "unidade": u, "disponibilizado": d, "utilizado": t, "saldo": round(d - t, 2)}
            for m, u, d, t in saldo
        ],
    }


RUAS = ["Rua Barão de Vila Franca", "Avenida Brasil", "Rua das Palmeiras", "Rua Doutor Lauro Vieira",
        "Estrada do Cipó", "Rua São Benedito", "Avenida Paulo Guilguer Reimberg", "Rua José Mattos Moraes",
        "Travessa Santa Rita", "Rua Ipê Amarelo", "Estrada Velha de Itapecerica"]
BAIRROS = ["Centro", "Cipó", "Jardim Campestre", "Vila Louro", "Santa Júlia", "Jardim Santa Tereza", "Filipinho"]
MATERIAIS = [
    ("Lâmpada vapor de sódio 70W", "un"), ("Reator para lâmpada vapor de sódio 70W/220V", "un"),
    ("Cabo de cobre PP 2 x 2,5 mm²", "m"), ("Lâmpada LED 58W", "un"), ("Luminária LED 58W", "un"),
    ("Conector Perfurante", "un"), ("Fita isolante", "rl"), ("Relé fotoelétrico com capacidade de 1000W", "un"),
    ("Base para relé fotocélula", "un"), ("Armação secundária pesada com um estribo e isolador roldana", "un"),
]


def pedido_grande(quantidade: int) -> dict:
    """Pedido com muitos serviços inventados (para medir tempo e tamanho)."""
    sorteio = random.Random(42)
    servicos, usado = [], {}
    for n in range(quantidade):
        materiais = []
        for nome, unidade in sorteio.sample(MATERIAIS, sorteio.randint(1, 5)):
            qtd = round(sorteio.uniform(2, 40), 1) if unidade == "m" else sorteio.randint(1, 4)
            materiais.append((nome, qtd, unidade))
            usado[nome] = usado.get(nome, 0) + qtd
        endereco = f"{sorteio.choice(RUAS)}, {sorteio.randint(1, 3000)} — {sorteio.choice(BAIRROS)}"
        data = f"{3 + n * 20 // max(quantidade, 1):02d}/11/2026"
        servicos.append(_servico(n + 2, endereco, data, materiais, antes=("em pé", "deitada")[n % 2], depois=("em pé", "deitada")[(n // 2) % 2]))
    saldo = [
        {"material": nome, "unidade": unidade, "disponibilizado": 500, "utilizado": round(usado.get(nome, 0), 2),
         "saldo": round(500 - usado.get(nome, 0), 2)}
        for nome, unidade in MATERIAIS
    ]
    return {
        "nome_arquivo": f"Amostra com {quantidade} serviços",
        "cidade": "Embu-Guaçu – SP",
        "periodo": {"inicio": servicos[0]["data"], "fim": servicos[-1]["data"]} if servicos else {"inicio": "", "fim": ""},
        "servicos": servicos,
        "saldo": saldo,
    }


def fotos_falsas(corpo: dict, lado: int) -> dict[str, bytes | ErroFoto]:
    """As "originais" de cada ID do pedido, como viriam do Drive (todas diferentes)."""
    fotos: dict[str, bytes | ErroFoto] = {}
    for numero, servico in enumerate(corpo["servicos"]):
        for momento in ("antes", "depois"):
            for ordem, id_arquivo in enumerate(servico[f"fotos_{momento}"], start=1):
                if id_arquivo.endswith("falta"):
                    fotos[id_arquivo] = ErroFoto(MOTIVO_DA_FALTA)
                    continue
                largura, altura = _tamanho(not id_arquivo.endswith("deitada"), lado)
                rotulo = f"{momento.upper()} {ordem} · linha {servico['linha']}" if ordem > 1 else f"{momento.upper()} · linha {servico['linha']}"
                fotos[id_arquivo] = foto_falsa(rotulo, largura, altura, semente=numero * 6 + (momento == "depois") * 3 + ordem)
    return fotos


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Gera um relatório de exemplo (.docx) com fotos falsas, sem acessar o Google.")
    parser.add_argument("saida", type=Path, nargs="?", default=RAIZ / "saida" / "amostra.docx")
    parser.add_argument("--servicos", type=int, default=0, help="inventa N serviços (sem isto: a amostra do design)")
    parser.add_argument("--lado", type=int, default=LADO_DO_APP, help="lado maior das fotos falsas, em px")
    parser.add_argument("--simultaneos", type=int, default=16, help="fotos preparadas ao mesmo tempo")
    argumentos = parser.parse_args(argv)

    corpo = pedido_grande(argumentos.servicos) if argumentos.servicos else pedido_de_exemplo()
    print("Criando as fotos falsas...")
    originais = fotos_falsas(corpo, argumentos.lado)
    tamanho_originais = sum(len(f) for f in originais.values() if isinstance(f, bytes))
    pedido = ler_pedido(corpo)
    tempos: dict[str, float] = {}

    def baixar(ids: list[str], preparar: Preparar) -> dict[str, bytes | ErroFoto]:
        """Como o google_drive.baixar_fotos, mas as "originais" já estão na memória."""

        def preparar_uma(id_arquivo: str) -> bytes | ErroFoto:
            original = originais.get(id_arquivo, ErroFoto(MOTIVO_DA_FALTA))
            if isinstance(original, ErroFoto):
                return original
            try:
                return preparar(original)
            except ErroFoto as erro:
                return erro

        comeco = time.perf_counter()
        with ThreadPoolExecutor(max_workers=argumentos.simultaneos) as executor:
            fotos = dict(zip(ids, executor.map(preparar_uma, ids)))
        tempos["fotos"] = time.perf_counter() - comeco
        return fotos

    inicio = time.perf_counter()
    resultado = montar_relatorio(pedido, baixar)
    total = time.perf_counter() - inicio

    argumentos.saida.parent.mkdir(parents=True, exist_ok=True)
    argumentos.saida.write_bytes(resultado.docx)
    caminho_do_saldo(argumentos.saida).write_bytes(resultado.saldo)
    quantidade_fotos = sum(isinstance(f, bytes) for f in originais.values())
    orcamento = imagens.orcamento_por_foto(len(originais))
    lado, qualidade = imagens.lado_e_qualidade(orcamento)
    mb = imagens.MB
    print(f"Relatório salvo em {argumentos.saida}; saldo em {caminho_do_saldo(argumentos.saida)}")
    print(f"  {len(pedido.servicos)} serviços, {resultado.paginas} páginas, {quantidade_fotos} fotos falsas de {argumentos.lado} px "
          f"({tamanho_originais / mb:.1f} MB)")
    print(f"  orçamento por foto: {orcamento / imagens.KB:.0f} KB (lado {lado} px, qualidade {qualidade})")
    print(f"  preparar as fotos: {tempos.get('fotos', 0):.2f} s ({argumentos.simultaneos} ao mesmo tempo)")
    tamanho = len(resultado.docx) + len(resultado.saldo)
    print(f"  montar os documentos: {total - tempos.get('fotos', 0):.2f} s; total: {total:.2f} s")
    print(f"  relatório: {len(resultado.docx) / mb:.1f} MB; saldo: {len(resultado.saldo) / imagens.KB:.0f} KB; "
          f"resposta em base64: {tamanho * 4 / 3 / mb:.1f} MB")
    for ocorrencia in resultado.ocorrencias:
        print(f"  - {ocorrencia}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
