"""Funções de apoio para os testes."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph
from PIL import Image

RAIZ_PROJETO = Path(__file__).resolve().parent.parent
EMU_POR_PONTO = 12700


def foto_jpeg(largura: int = 300, altura: int = 400, cor: str = "steelblue") -> bytes:
    saida = io.BytesIO()
    Image.new("RGB", (largura, altura), cor).save(saida, "JPEG")
    return saida.getvalue()


def material(nome: str = "Lâmpada LED 58W", quantidade=1, unidade: str = "un") -> dict:
    return {"nome": nome, "quantidade": quantidade, "unidade": unidade}


def servico(linha: int = 2, **mudancas) -> dict:
    """Um serviço válido (como a planilha manda), com as mudanças pedidas."""
    base = {
        "linha": linha,
        "endereco": f"Rua Barão de Vila Franca, {linha}0 — Centro",
        "data": "18/11/2026",
        "fotos_antes": [f"antes-da-linha-{str(linha).zfill(3)}"],
        "fotos_depois": [f"depois-da-linha-{str(linha).zfill(3)}"],
        "materiais": [material(), material("Cabo de cobre PP 2 x 2,5 mm²", 2.5, "m")],
    }
    return {**base, **mudancas}


def saldo(material_: str = "Lâmpada LED 58W", unidade: str = "un", disponibilizado=10, utilizado=3) -> dict:
    return {
        "material": material_,
        "unidade": unidade,
        "disponibilizado": disponibilizado,
        "utilizado": utilizado,
        "saldo": round(disponibilizado - utilizado, 2),
    }


def corpo(servicos: list[dict] | None = None, saldos: list[dict] | None = None, **mudancas) -> dict:
    """O corpo de um pedido válido."""
    base = {
        "nome_arquivo": "Relatório fotográfico 03-11-2026 a 22-11-2026",
        "cidade": "Embu-Guaçu – SP",
        "periodo": {"inicio": "03/11/2026", "fim": "22/11/2026"},
        "servicos": [servico()] if servicos is None else servicos,
        "saldo": [saldo()] if saldos is None else saldos,
    }
    return {**base, **mudancas}


# ---------------------------------------------------------------------------------------------------
# Leitura do .docx (python-docx, só nos testes)


def abrir_docx(dados: bytes):
    assert dados.startswith(b"PK\x03\x04"), "não é um .docx (zip)"
    return Document(io.BytesIO(dados))


def parte_do_zip(dados: bytes, nome: str) -> bytes:
    """Uma parte do .docx (ex.: "word/fontTable.xml")."""
    with zipfile.ZipFile(io.BytesIO(dados)) as arquivo:
        return arquivo.read(nome)


def partes(dados: bytes) -> list[str]:
    with zipfile.ZipFile(io.BytesIO(dados)) as arquivo:
        return arquivo.namelist()


def paginas(documento) -> list[list]:
    """Os elementos do corpo (parágrafos e tabelas) de cada página. Uma página nova começa no parágrafo com
    "quebra de página antes"; o relatório não deixa o Word quebrar as páginas sozinho."""
    grupos: list[list] = [[]]
    for elemento in documento.element.body:
        if elemento.tag == qn("w:sectPr"):
            continue
        if elemento.tag == qn("w:p") and elemento.find(f"{qn('w:pPr')}/{qn('w:pageBreakBefore')}") is not None:
            grupos.append([])
        grupos[-1].append(elemento)
    return grupos


def trechos(elementos: list) -> list[dict]:
    """Cada trecho de texto dos elementos: texto (com "\\n" nas quebras de linha), fonte, tamanho e cor."""
    saida = []
    for elemento in elementos:
        for run in elemento.iter(qn("w:r")):
            pedacos = []
            for filho in run:
                if filho.tag == qn("w:t"):
                    pedacos.append(filho.text or "")
                elif filho.tag == qn("w:br"):
                    pedacos.append("\n")
            if not pedacos:
                continue
            propriedades = run.find(qn("w:rPr"))
            fonte = propriedades.find(qn("w:rFonts"))
            tamanho = propriedades.find(qn("w:sz"))
            cor = propriedades.find(qn("w:color"))
            espaco = propriedades.find(qn("w:spacing"))
            saida.append(
                {
                    "texto": "".join(pedacos),
                    "fonte": fonte.get(qn("w:ascii")) if fonte is not None else None,
                    "tamanho": int(tamanho.get(qn("w:val"))) / 2 if tamanho is not None else None,
                    "cor": cor.get(qn("w:val")) if cor is not None else None,
                    "entre_letras": int(espaco.get(qn("w:val"))) / 20 if espaco is not None else 0,
                    "paragrafo": next(run.iterancestors(qn("w:p"))),
                }
            )
    return saida


def trecho(elementos: list, texto: str) -> dict:
    """O trecho com exatamente esse texto (falha se não houver)."""
    achados = [t for t in trechos(elementos) if t["texto"] == texto]
    assert achados, f"{texto!r} não está na página: {[t['texto'] for t in trechos(elementos)]}"
    return achados[0]


def texto_de(elementos: list) -> str:
    return "\n".join(t["texto"] for t in trechos(elementos))


def formato(paragrafo_xml):
    """paragraph_format do python-docx para o parágrafo (w:p)."""
    return Paragraph(paragrafo_xml, None).paragraph_format


def tabelas(elementos: list) -> list:
    return [elemento for elemento in elementos if elemento.tag == qn("w:tbl")]


def imagens(parte_word, elementos: list) -> list[dict]:
    """Imagens dos elementos: largura e altura em pontos, os bytes e a descrição. parte_word: a parte do
    arquivo onde estão (documento.part, ou secao.header.part para o cabeçalho)."""
    saida = []
    for elemento in elementos:
        for inline in elemento.iter(qn("wp:inline")):
            extensao = inline.find(qn("wp:extent"))
            blip = next(inline.iter(qn("a:blip")))
            rid = blip.get(qn("r:embed"))
            saida.append(
                {
                    "largura": int(extensao.get("cx")) / EMU_POR_PONTO,
                    "altura": int(extensao.get("cy")) / EMU_POR_PONTO,
                    "dados": parte_word.related_parts[rid].blob,
                    "descricao": inline.find(qn("wp:docPr")).get("descr"),
                    "rid": rid,
                }
            )
    return saida


def propriedade(elemento, caminho: str, atributo: str = "w:val"):
    """Atributo de um filho (ex.: propriedade(tc, "w:tcPr/w:shd", "w:fill")); None se não houver."""
    no = elemento.find("/".join(qn(pedaco) for pedaco in caminho.split("/")))
    return None if no is None else no.get(qn(atributo))


def tem(elemento, caminho: str) -> bool:
    """O filho existe (ex.: tem(tr, "w:trPr/w:tblHeader"))."""
    return elemento.find("/".join(qn(pedaco) for pedaco in caminho.split("/"))) is not None
