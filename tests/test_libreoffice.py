"""Onde cada coisa cai na página, como um editor de texto mostra: a amostra é convertida em PDF pelo
LibreOffice (que abre o .docx como o Word) e as posições são lidas do PDF. São as do design, em pontos,
com y medido de cima para baixo.

Opcional: só roda com o LibreOffice instalado (no Mac: brew install --cask libreoffice).
"""

import shutil
import subprocess
from pathlib import Path

import pymupdf
import pytest

from relatorio import amostra

LIBREOFFICE_DO_MAC = Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")
SOFFICE = shutil.which("soffice") or (str(LIBREOFFICE_DO_MAC) if LIBREOFFICE_DO_MAC.exists() else None)
pytestmark = pytest.mark.skipif(not SOFFICE, reason="LibreOffice não está instalado")
FOLGA = 1.5  # o LibreOffice arredonda um pouco diferente do Word
R = 553.3  # borda direita das tabelas
FONTES_DO_RELATORIO = {"BarlowCondensed-SemiBold", "Barlow-Regular", "Barlow-Medium", "Barlow-Regular-tnum"}


@pytest.fixture(scope="module")
def pdfs(tmp_path_factory):
    pasta = tmp_path_factory.mktemp("libreoffice")
    relatorio = pasta / "amostra.docx"
    assert amostra.main([str(relatorio), "--lado", "800"]) == 0
    saldo = pasta / "amostra - saldo de materiais.docx"
    # Perfil próprio do LibreOffice: funciona mesmo com ele aberto e não mexe no perfil de quem usa.
    perfil = f"-env:UserInstallation={(pasta / 'perfil').as_uri()}"
    subprocess.run(
        [SOFFICE, perfil, "--headless", "--convert-to", "pdf", "--outdir", str(pasta), str(relatorio), str(saldo)],
        check=True,
        capture_output=True,
        timeout=300,
    )
    return pymupdf.open(pasta / "amostra.pdf"), pymupdf.open(pasta / "amostra - saldo de materiais.pdf")


def trechos(pagina) -> list[dict]:
    saida = []
    for bloco in pagina.get_text("dict")["blocks"]:
        for linha in bloco.get("lines", []):
            for trecho_ in linha["spans"]:
                if trecho_["text"].strip():
                    saida.append(
                        {"texto": trecho_["text"], "fonte": trecho_["font"].split("+")[-1], "x": trecho_["origin"][0],
                         "base": trecho_["origin"][1], "x1": trecho_["bbox"][2]}
                    )
    return saida


def trecho(pagina, texto: str) -> dict:
    achados = [t for t in trechos(pagina) if t["texto"] == texto]
    assert achados, f"{texto!r} não está na página: {[t['texto'] for t in trechos(pagina)]}"
    return achados[0]


def linhas_horizontais(pagina) -> list[float]:
    return sorted({round(item[1].y, 2) for desenho in pagina.get_drawings() for item in desenho["items"] if item[0] == "l"})


def fotos(pagina) -> list[tuple]:
    return [tuple(i["bbox"]) for i in pagina.get_image_info() if i["bbox"][1] > 100]


def perto(valor: float, esperado: float) -> bool:
    return abs(valor - esperado) <= FOLGA


def pagina_com(pdf, *textos: str):
    """A 1ª página que tem todos esses textos."""
    for pagina in pdf:
        if all(texto in pagina.get_text() for texto in textos):
            return pagina
    raise AssertionError(f"nenhuma página com {textos}")


def test_paginas_e_fontes_embutidas(pdfs):
    relatorio, saldo = pdfs
    assert relatorio.page_count == 1 + 7 + 1 + 2  # capa, 7 serviços, 1 continuação e 2 de fotos a mais: as que o gerador contou
    assert saldo.page_count == 1
    usadas = {fonte[3].split("+")[-1] for pagina in relatorio for fonte in pagina.get_fonts()}
    assert usadas == FONTES_DO_RELATORIO  # o LibreOffice usou as fontes de dentro do .docx
    assert {fonte[3].split("+")[-1] for fonte in saldo[0].get_fonts()} == FONTES_DO_RELATORIO | {"Barlow-SemiBold-tnum"}


def test_capa(pdfs):
    capa = pdfs[0][0]
    titulo = trecho(capa, "Relatório fotográfico")
    assert perto(titulo["base"], 519.5) and perto((titulo["x"] + titulo["x1"]) / 2, 297.65)
    subtitulo = trecho(capa, "Embu-Guaçu – SP · 03/11/2026 a 22/11/2026")
    assert perto(subtitulo["base"], 549.5) and perto((subtitulo["x"] + subtitulo["x1"]) / 2, 297.65)
    [logo] = capa.get_image_info()
    x0, topo, x1, fundo = logo["bbox"]
    assert perto(x0, 149.15) and perto(x1, 446.15) and perto(topo, 200.25) and perto(fundo - topo, 297 * 902 / 1109)


def test_posicoes_da_pagina_do_servico(pdfs):
    pagina = pdfs[0][1]
    assert perto(trecho(pagina, "Rua Barão de Vila Franca, 120 — Centro")["base"], 120.4)
    assert perto(trecho(pagina, "03/11/2026")["base"], 140.25)
    for texto, x in (("Antes", 42), ("Depois", 303.3)):
        rotulo = trecho(pagina, texto)
        assert perto(rotulo["x"], x) and perto(rotulo["base"], 180)
    antes, depois = sorted(fotos(pagina))
    assert perto(antes[0], 42) and perto(antes[1], 192) and perto(antes[3], 526)  # foto em pé: a caixa toda
    assert perto(depois[0], 303.3) and perto(depois[2], R)
    assert perto(trecho(pagina, "Materiais utilizados")["base"], 572)
    assert perto(trecho(pagina, "Material")["base"], 592.5) and perto(trecho(pagina, "Qtd.")["x1"], R)
    primeira = trecho(pagina, "Lâmpada vapor de sódio 70W")
    assert perto(primeira["x"], 42) and perto(primeira["base"], 618.6)
    assert perto(trecho(pagina, "Reator para lâmpada vapor de sódio 70W/220V")["base"], 618.6 + 27.8)
    assert all(perto(a, b) for a, b in zip(linhas_horizontais(pagina), [601, 628.8, 656.6, 684.4, 712.2]))


def test_foto_que_falta_no_meio_da_caixa(pdfs):
    pagina = pagina_com(pdfs[0], "Rua das Palmeiras")  # a foto de depois falta
    aviso = trecho(pagina, "Foto não disponível")
    assert perto((aviso["x"] + aviso["x1"]) / 2, 303.3 + 125) and 192 < aviso["base"] < 526
    [icone] = [i["bbox"] for i in pagina.get_image_info() if i["bbox"][0] > 303]
    assert perto(icone[2] - icone[0], 63) and perto((icone[0] + icone[2]) / 2, 303.3 + 125)


def test_endereco_em_duas_linhas_desce_o_resto(pdfs):
    pagina = pagina_com(pdfs[0], "Estrada Municipal")
    titulo = [t for t in trechos(pagina) if t["fonte"] == "BarlowCondensed-SemiBold"]
    assert len(titulo) == 2 and perto(titulo[1]["base"] - titulo[0]["base"], 20)
    assert perto(trecho(pagina, "Antes")["base"], 180 + 20)


def test_nada_passa_do_limite_de_baixo(pdfs):
    relatorio, saldo = pdfs
    for pagina in list(relatorio) + list(saldo):
        assert all(y <= 800 + FOLGA for y in linhas_horizontais(pagina))
        assert all(t["base"] <= 800 for t in trechos(pagina))


def test_muitos_materiais_e_continuacao(pdfs):
    relatorio = pdfs[0]
    muitos = pagina_com(relatorio, "Rua Doutor Lauro Vieira")  # 10 materiais: as fotos diminuem
    assert perto(max(linhas_horizontais(muitos)), 800)
    assert all(foto[3] - foto[1] < 334 for foto in fotos(muitos))
    continuacao = pagina_com(relatorio, "Materiais utilizados (continuação)")  # Praça da Matriz: 14 materiais
    assert perto(trecho(continuacao, "Materiais utilizados (continuação)")["base"], 180)
    assert trecho(continuacao, "Praça da Matriz, 1 — Centro") and fotos(continuacao) == []


def test_pagina_das_fotos_a_mais(pdfs):
    pagina = pagina_com(pdfs[0], "Rua Barão de Vila Franca", "Depois 3")  # 2 fotos de antes e 3 de depois
    assert perto(trecho(pagina, "Rua Barão de Vila Franca, 120 — Centro")["base"], 120.4)
    for texto, x, base in (("Antes 2", 42, 180), ("Depois 2", 303.3, 180), ("Depois 3", 303.3, 504)):
        rotulo = trecho(pagina, texto)
        assert perto(rotulo["x"], x) and perto(rotulo["base"], base)
    assert "Antes 3" not in pagina.get_text()
    caixas = sorted(fotos(pagina), key=lambda c: (c[1], c[0]))
    assert len(caixas) == 3 and all(c[3] <= 800 + FOLGA for c in caixas)
    deitadas, em_pe = caixas[:2], caixas[2]  # as deitadas no meio da caixa de 192 a 476; a em pé ocupa a altura toda
    assert all(perto((c[1] + c[3]) / 2, 192 + 284 / 2) for c in deitadas)
    assert perto(em_pe[1], 516) and perto(em_pe[3], 800)
    praca = pagina_com(pdfs[0], "Praça da Matriz", "Antes 2")  # depois da continuação dos materiais
    assert praca.number == pagina_com(pdfs[0], "Materiais utilizados (continuação)").number + 1


def test_posicoes_do_saldo(pdfs):
    pagina = pdfs[1][0]
    assert perto(trecho(pagina, "Saldo de materiais")["base"], 120.4)
    assert perto(trecho(pagina, "Embu-Guaçu – SP · 03/11/2026 a 22/11/2026")["base"], 140.25)
    for texto, borda, valor in (("Material", "x", 42), ("Unid.", "x", 289.6), ("Disponibilizado", "x1", 415.6), ("Utilizado", "x1", 487.6), ("Saldo", "x1", R)):
        cabecalho = trecho(pagina, texto)
        assert perto(cabecalho[borda], valor) and perto(cabecalho["base"], 172)
    primeira = trecho(pagina, "Reator para lâmpada vapor de sódio 70W/220V")
    assert perto(primeira["base"], 180.75 + 18.5)
    assert perto(trecho(pagina, "Lâmpada vapor de sódio 70W")["base"], 180.75 + 18.5 + 29.5)
    assert perto(trecho(pagina, "−2")["x1"], R)
