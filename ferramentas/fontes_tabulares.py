"""Cria as fontes Barlow com números tabulares, usadas nas tabelas do relatório.

No design, as tabelas usam números tabulares (todos os algarismos com a mesma largura): "1 un" e
"2 un" ocupam o mesmo espaço e os números das colunas ficam alinhados. A fonte Barlow tem esses
números (o recurso OpenType "tnum"), mas o Word não o liga sozinho (e outros programas nem têm a
opção). Por isso este script grava uma cópia da fonte em que os algarismos já são os tabulares: a
"Barlow Tnum", que vai embutida nos documentos do relatório.

Rodar só se as fontes mudarem (precisa do fonttools, que está em requirements-dev.txt):

    python ferramentas/fontes_tabulares.py

A licença da Barlow (OFL, em relatorio/recursos/fontes/OFL.txt) permite fontes modificadas.
"""

from __future__ import annotations

from pathlib import Path

from fontTools.ttLib import TTFont

PASTA = Path(__file__).resolve().parent.parent / "relatorio" / "recursos" / "fontes"
FONTES = ("Barlow-Regular", "Barlow-SemiBold")
SUFIXO = "-tnum"
ALGARISMOS = range(ord("0"), ord("9") + 1)


def numeros_tabulares(fonte: TTFont) -> dict[str, str]:
    """Troca de cada algarismo pelo tabular (ex.: "one" -> "one.tf"), lida do recurso "tnum"."""
    gsub = fonte["GSUB"].table
    troca: dict[str, str] = {}
    for registro in gsub.FeatureList.FeatureRecord:
        if registro.FeatureTag != "tnum":
            continue
        for indice in registro.Feature.LookupListIndex:
            for subtabela in gsub.LookupList.Lookup[indice].SubTable:
                subtabela = getattr(subtabela, "ExtSubTable", subtabela)
                troca.update(getattr(subtabela, "mapping", {}) or {})
    return troca


def criar(nome: str) -> Path:
    fonte = TTFont(PASTA / f"{nome}.ttf")
    troca = numeros_tabulares(fonte)
    trocados = 0
    for tabela in fonte["cmap"].tables:
        if not tabela.isUnicode():
            continue
        for codigo in ALGARISMOS:
            glifo = tabela.cmap.get(codigo)
            if glifo in troca:
                tabela.cmap[codigo] = troca[glifo]
                trocados += 1
    if not trocados:
        raise SystemExit(f"{nome}: a fonte não tem números tabulares (recurso tnum).")
    # Nome próprio, para não ser confundida com a Barlow original se alguém instalar o arquivo.
    for registro in fonte["name"].names:
        if registro.nameID in (1, 3, 4, 6, 16):
            texto = registro.toUnicode()
            novo = texto.replace("Barlow", "Barlow Tnum", 1) if registro.nameID != 6 else f"{texto}{SUFIXO}"
            registro.string = novo
    destino = PASTA / f"{nome}{SUFIXO}.ttf"
    fonte.save(destino)
    return destino


def main() -> None:
    for nome in FONTES:
        print(f"Criada: {criar(nome).relative_to(PASTA.parent.parent.parent)}")


if __name__ == "__main__":
    main()
