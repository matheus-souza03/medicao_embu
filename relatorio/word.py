"""Arquivo do Word (.docx) escrito direto no formato do Word (WordprocessingML), sem bibliotecas.

Só o que os documentos do relatório usam: parágrafos, tabelas, imagens, um cabeçalho com imagem, fontes
embutidas e uma seção com o tamanho da página. Cada parte do .docx é um XML montado aqui, com os
elementos na ordem do padrão (ECMA-376): fora dessa ordem o Word diz que o arquivo tem "conteúdo ilegível".

As fontes vão dentro do arquivo, e o Word mostra o documento com elas mesmo num computador que não as tem.
O padrão pede a fonte embutida "ofuscada": os 32 primeiros bytes passam por um XOR com a chave dela (um GUID).

Medidas em pontos; o Word usa twips (1/20 de ponto) nas páginas e tabelas e EMU (1/12.700) nas imagens.
"""

from __future__ import annotations

import hashlib
import re
import uuid
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture"
_ESPACOS_DE_NOMES = f'xmlns:w="{W}" xmlns:r="{R}" xmlns:wp="{WP}" xmlns:a="{A}" xmlns:pic="{PIC}"'
_INICIO_DO_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

_RELACAO = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
_RELACAO_PROPRIEDADES = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties"
_TIPO_WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml."
_COMPATIBILIDADE = "http://schemas.microsoft.com/office/word"

# Letras que não podem ir num XML (caracteres de controle, metades de emoji soltas): saem do texto.
_FORA_DO_XML = re.compile("[^\t\n\r -퟿-�\U00010000-\U0010ffff]")


def twips(pontos: float) -> int:
    return round(pontos * 20)


def _emu(pontos: float) -> int:
    return round(pontos * 12700)


def _texto(texto: str) -> str:
    return escape(_FORA_DO_XML.sub("", texto))


def _atributo(texto: str) -> str:
    """Valor de atributo já entre aspas."""
    return quoteattr(_FORA_DO_XML.sub("", texto))


# ---------------------------------------------------------------------------------------------------
# Texto, parágrafos e tabelas


@dataclass(frozen=True)
class Letra:
    """Formatação de um trecho: a fonte (o nome da família, como aparece no Word), o tamanho em pontos
    (o Word só aceita meios pontos), a cor ("0F2522") e o espaço a mais entre as letras, em pontos."""

    fonte: str
    tamanho: float
    cor: str
    entre_letras: float = 0


def trecho(texto: str, letra: Letra) -> str:
    """Trecho de texto (w:r). Cada "\\n" vira uma quebra de linha."""
    partes = "<w:br/>".join(f'<w:t xml:space="preserve">{_texto(parte)}</w:t>' for parte in texto.split("\n"))
    return f"<w:r>{_propriedades_da_letra(letra)}{partes}</w:r>"


def _propriedades_da_letra(letra: Letra) -> str:
    fonte = _atributo(letra.fonte)
    tamanho = round(letra.tamanho * 2)  # em meios pontos
    espaco = f'<w:spacing w:val="{twips(letra.entre_letras)}"/>' if letra.entre_letras else ""
    # noProof: sem o sublinhado vermelho da correção ortográfica nos endereços e nomes de material.
    return (
        f"<w:rPr><w:rFonts w:ascii={fonte} w:hAnsi={fonte} w:eastAsia={fonte} w:cs={fonte}/><w:noProof/>"
        f'<w:color w:val="{letra.cor}"/>{espaco}<w:sz w:val="{tamanho}"/><w:szCs w:val="{tamanho}"/></w:rPr>'
    )


def paragrafo(
    conteudo: str = "",
    *,
    linha: float = 0,
    antes: float = 0,
    depois: float = 0,
    alinhar: str = "",
    recuo: tuple[float, float] = (0, 0),
    quebra_de_pagina: bool = False,
    marca: float = 0,
) -> str:
    """Parágrafo (w:p).

    linha: altura exata de cada linha, em pontos (0: a altura que o conteúdo pedir, como numa imagem).
    antes, depois: espaço acima e abaixo. alinhar: "center" ou "right". recuo: (esquerda, direita).
    quebra_de_pagina: o parágrafo começa numa página nova.
    marca: tamanho da letra da marca de parágrafo; pequena, a linha de uma imagem fica do tamanho dela.
    """
    regra = f'w:line="{twips(linha)}" w:lineRule="exact"' if linha else 'w:line="240" w:lineRule="auto"'
    marca_ = round(marca * 2)
    esquerda, direita = recuo
    propriedades = (
        ("<w:pageBreakBefore/>" if quebra_de_pagina else "")
        + f'<w:spacing w:before="{twips(antes)}" w:after="{twips(depois)}" {regra}/>'
        + (f'<w:ind w:left="{twips(esquerda)}" w:right="{twips(direita)}"/>' if esquerda or direita else "")
        + (f'<w:jc w:val="{alinhar}"/>' if alinhar else "")
        + (f'<w:rPr><w:sz w:val="{marca_}"/><w:szCs w:val="{marca_}"/></w:rPr>' if marca else "")
    )
    return f"<w:p><w:pPr>{propriedades}</w:pPr>{conteudo}</w:p>"


def tabela(larguras: list[int], linhas: list[str]) -> str:
    """Tabela (w:tbl) sem bordas e sem margem dentro das células, com as colunas fixas (em twips)."""
    grade = "".join(f'<w:gridCol w:w="{largura}"/>' for largura in larguras)
    sem_margem = "".join(f'<w:{lado} w:w="0" w:type="dxa"/>' for lado in ("top", "left", "bottom", "right"))
    return (
        f'<w:tbl><w:tblPr><w:tblW w:w="{sum(larguras)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>'
        f"<w:tblCellMar>{sem_margem}</w:tblCellMar></w:tblPr><w:tblGrid>{grade}</w:tblGrid>{''.join(linhas)}</w:tbl>"
    )


def linha_da_tabela(celulas: list[str], altura: float, *, exata: bool = False, repetir: bool = False) -> str:
    """Linha (w:tr) que nunca se divide entre duas páginas.

    altura: em pontos; exata ou, sem exata, a mínima (a linha cresce se o texto pedir).
    repetir: a linha se repete no alto de cada página por onde a tabela passar (a dos títulos).
    """
    regra = "exact" if exata else "atLeast"
    repetida = "<w:tblHeader/>" if repetir else ""
    return (
        f'<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="{twips(altura)}" w:hRule="{regra}"/>{repetida}</w:trPr>'
        f"{''.join(celulas)}</w:tr>"
    )


def celula(
    conteudo: str,
    largura: int,
    *,
    vertical: str = "top",
    fundo: str = "",
    borda_de_baixo: tuple[str, float] | None = None,
    colunas: int = 1,
) -> str:
    """Célula (w:tc), sem margem dentro: o texto é posicionado pelo espaço antes do parágrafo. Os programas
    não tratam igual as margens de cima e de baixo numa linha de altura fixa (o LibreOffice soma as duas à
    altura da linha); o espaço do parágrafo conta igual em todos.

    largura em twips; vertical: "top", "center" ou "bottom"; fundo: cor; borda_de_baixo: (cor, espessura
    em pontos); colunas: quantas colunas da grade a célula ocupa.
    """
    propriedades = f'<w:tcW w:w="{largura}" w:type="dxa"/>'
    if colunas > 1:
        propriedades += f'<w:gridSpan w:val="{colunas}"/>'
    if borda_de_baixo:
        cor, espessura = borda_de_baixo
        propriedades += (
            f'<w:tcBorders><w:bottom w:val="single" w:sz="{round(espessura * 8)}" w:space="0" w:color="{cor}"/></w:tcBorders>'
        )
    if fundo:
        propriedades += f'<w:shd w:val="clear" w:color="auto" w:fill="{fundo}"/>'
    propriedades += f'<w:vAlign w:val="{vertical}"/>'
    return f"<w:tc><w:tcPr>{propriedades}</w:tcPr>{conteudo or paragrafo()}</w:tc>"


# ---------------------------------------------------------------------------------------------------
# O arquivo


@dataclass(frozen=True)
class Pagina:
    """Tamanho da página e margens, em pontos. cabecalho: do alto da página ao cabeçalho."""

    largura: float
    altura: float
    topo: float
    direita: float
    baixo: float
    esquerda: float
    cabecalho: float


class _Relacoes:
    """As ligações de uma parte do arquivo com as outras (estilos, imagens...), cada uma com seu rId."""

    def __init__(self):
        self._ids: dict[tuple[str, str], str] = {}

    def ligar(self, tipo: str, destino: str) -> str:
        chave = (tipo, destino)
        if chave not in self._ids:
            self._ids[chave] = f"rId{len(self._ids) + 1}"
        return self._ids[chave]

    def __bool__(self) -> bool:
        return bool(self._ids)

    def xml(self) -> str:
        itens = "".join(
            f'<Relationship Id="{rid}" Type="{tipo}" Target="{destino}"/>' for (tipo, destino), rid in self._ids.items()
        )
        return f'{_INICIO_DO_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{itens}</Relationships>'


class ArquivoWord:
    """Um documento do Word montado aos poucos: adicionar() recebe o XML do corpo, na ordem.

    fontes: nome da família (como em Letra) -> arquivo .ttf; vão embutidas as que o documento usa.
    letra_padrao: a do estilo Normal (a que o Word usa no que alguém digitar no documento).
    """

    def __init__(self, titulo: str, assunto: str, pagina: Pagina, letra_padrao: Letra, fontes: dict[str, Path]):
        self._titulo = titulo
        self._assunto = assunto
        self._pagina = pagina
        self._letra_padrao = letra_padrao
        self._fontes = fontes
        self._corpo: list[str] = []
        self._cabecalho = ""
        self._capa_sem_cabecalho = False
        self._midias: dict[str, str] = {}  # resumo (sha1) da imagem -> "media/imagem1.jpeg"
        self._arquivos_de_midia: dict[str, bytes] = {}
        self._relacoes = _Relacoes()
        self._relacoes_do_cabecalho = _Relacoes()
        self._ultimo_desenho = 0

    def adicionar(self, xml: str) -> None:
        self._corpo.append(xml)

    def definir_cabecalho(self, xml: str, capa_sem_cabecalho: bool = False) -> None:
        """Parágrafos do cabeçalho de todas as páginas; capa_sem_cabecalho: a 1ª página fica sem."""
        self._cabecalho = xml
        self._capa_sem_cabecalho = capa_sem_cabecalho

    def imagem(self, dados: bytes, no_cabecalho: bool = False) -> str:
        """Guarda a imagem (JPEG ou PNG) no arquivo, uma vez só, e devolve o rId para usar em desenho()."""
        resumo = hashlib.sha1(dados).hexdigest()
        caminho = self._midias.get(resumo)
        if caminho is None:
            extensao = "png" if dados.startswith(b"\x89PNG") else "jpeg"
            caminho = self._midias[resumo] = f"media/imagem{len(self._midias) + 1}.{extensao}"
            self._arquivos_de_midia[f"word/{caminho}"] = dados
        relacoes = self._relacoes_do_cabecalho if no_cabecalho else self._relacoes
        return relacoes.ligar(_RELACAO + "image", caminho)

    def desenho(self, rid: str, largura: float, altura: float, descricao: str) -> str:
        """Trecho (w:r) com a imagem na linha do texto, com largura e altura em pontos."""
        self._ultimo_desenho += 1
        numero = self._ultimo_desenho
        cx, cy = _emu(largura), _emu(altura)
        return (
            '<w:r><w:rPr><w:noProof/><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr><w:drawing>'
            f'<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/>'
            '<wp:effectExtent l="0" t="0" r="0" b="0"/>'
            f'<wp:docPr id="{numero}" name="Imagem {numero}" descr={_atributo(descricao)}/>'
            '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
            f'<a:graphic><a:graphicData uri="{PIC}"><pic:pic>'
            f'<pic:nvPicPr><pic:cNvPr id="{numero}" name="Imagem {numero}"/><pic:cNvPicPr/></pic:nvPicPr>'
            f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
            "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
        )

    def salvar(self) -> bytes:
        """O .docx inteiro."""
        corpo = "".join(self._corpo)
        usadas = set(re.findall(r'w:ascii="([^"]+)"', corpo + self._cabecalho)) | {self._letra_padrao.fonte}
        fontes = [nome for nome in self._fontes if nome in usadas]

        partes: dict[str, str | bytes] = {}
        rid_cabecalho = self._relacoes.ligar(_RELACAO + "header", "header1.xml")
        partes["word/header1.xml"] = f"{_INICIO_DO_XML}<w:hdr {_ESPACOS_DE_NOMES}>{self._cabecalho or paragrafo()}</w:hdr>"
        if self._relacoes_do_cabecalho:
            partes["word/_rels/header1.xml.rels"] = self._relacoes_do_cabecalho.xml()
        rid_capa = ""
        if self._capa_sem_cabecalho:
            rid_capa = self._relacoes.ligar(_RELACAO + "header", "header2.xml")
            partes["word/header2.xml"] = f"{_INICIO_DO_XML}<w:hdr {_ESPACOS_DE_NOMES}>{paragrafo(marca=1)}</w:hdr>"
        self._relacoes.ligar(_RELACAO + "styles", "styles.xml")
        self._relacoes.ligar(_RELACAO + "settings", "settings.xml")
        self._relacoes.ligar(_RELACAO + "fontTable", "fontTable.xml")

        partes["word/document.xml"] = (
            f"{_INICIO_DO_XML}<w:document {_ESPACOS_DE_NOMES}><w:body>{corpo}"
            f"{self._secao(rid_cabecalho, rid_capa)}</w:body></w:document>"
        )
        partes["word/styles.xml"] = self._estilos()
        partes["word/settings.xml"] = _CONFIGURACOES
        tabela_de_fontes, relacoes_das_fontes, arquivos_das_fontes = self._fontes_embutidas(fontes)
        partes["word/fontTable.xml"] = tabela_de_fontes
        if arquivos_das_fontes:
            partes["word/_rels/fontTable.xml.rels"] = relacoes_das_fontes
        partes.update(arquivos_das_fontes)
        partes.update(self._arquivos_de_midia)
        partes["word/_rels/document.xml.rels"] = self._relacoes.xml()
        partes["docProps/core.xml"] = self._propriedades()

        cabecalhos = [nome for nome in partes if nome.startswith("word/header") and nome.endswith(".xml")]
        primeiras = {
            "[Content_Types].xml": _tipos_de_conteudo(cabecalhos),
            "_rels/.rels": _RELACOES_DO_PACOTE,
        }
        saida = BytesIO()
        with zipfile.ZipFile(saida, "w") as arquivo:
            for nome, dados in {**primeiras, **partes}.items():
                info = zipfile.ZipInfo(nome, date_time=(1980, 1, 1, 0, 0, 0))
                info.external_attr = 0o644 << 16
                # Fotos (JPEG, PNG) já vêm comprimidas: guardar como estão é bem mais rápido.
                info.compress_type = zipfile.ZIP_STORED if nome.startswith("word/media/") else zipfile.ZIP_DEFLATED
                arquivo.writestr(info, dados.encode("utf-8") if isinstance(dados, str) else dados)
        return saida.getvalue()

    def _secao(self, rid_cabecalho: str, rid_capa: str) -> str:
        p = self._pagina
        referencias = f'<w:headerReference w:type="default" r:id="{rid_cabecalho}"/>'
        if rid_capa:
            referencias += f'<w:headerReference w:type="first" r:id="{rid_capa}"/>'
        return (
            f'<w:sectPr>{referencias}<w:pgSz w:w="{twips(p.largura)}" w:h="{twips(p.altura)}"/>'
            f'<w:pgMar w:top="{twips(p.topo)}" w:right="{twips(p.direita)}" w:bottom="{twips(p.baixo)}" '
            f'w:left="{twips(p.esquerda)}" w:header="{twips(p.cabecalho)}" w:footer="0" w:gutter="0"/>'
            f'<w:cols w:space="720"/>{"<w:titlePg/>" if rid_capa else ""}<w:docGrid w:linePitch="360"/></w:sectPr>'
        )

    def _estilos(self) -> str:
        letra = self._letra_padrao
        fonte = _atributo(letra.fonte)
        tamanho = round(letra.tamanho * 2)
        return (
            f'{_INICIO_DO_XML}<w:styles xmlns:w="{W}"><w:docDefaults><w:rPrDefault><w:rPr>'
            f"<w:rFonts w:ascii={fonte} w:hAnsi={fonte} w:eastAsia={fonte} w:cs={fonte}/>"
            f'<w:color w:val="{letra.cor}"/><w:sz w:val="{tamanho}"/><w:szCs w:val="{tamanho}"/><w:lang w:val="pt-BR"/>'
            '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>'
            "</w:pPr></w:pPrDefault></w:docDefaults>"
            '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
            '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont">'
            '<w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>'
            '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/>'
            '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/>'
            '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/>'
            '<w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
            '<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/>'
            '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/></w:style></w:styles>'
        )

    def _fontes_embutidas(self, nomes: list[str]) -> tuple[str, str, dict[str, bytes]]:
        relacoes = _Relacoes()
        itens, arquivos = [], {}
        for numero, nome in enumerate(nomes, start=1):
            chave = _chave_da_fonte(nome)
            caminho = f"fonts/fonte{numero}.odttf"
            arquivos[f"word/{caminho}"] = _fonte_ofuscada(self._fontes[nome], chave)
            rid = relacoes.ligar(_RELACAO + "font", caminho)
            itens.append(
                f'<w:font w:name={_atributo(nome)}><w:charset w:val="00"/><w:family w:val="swiss"/>'
                f'<w:pitch w:val="variable"/><w:embedRegular r:id="{rid}" w:fontKey="{chave}"/></w:font>'
            )
        tabela_ = f'{_INICIO_DO_XML}<w:fonts xmlns:w="{W}" xmlns:r="{R}">{"".join(itens)}</w:fonts>'
        return tabela_, relacoes.xml(), arquivos

    def _propriedades(self) -> str:
        agora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return (
            f"{_INICIO_DO_XML}<cp:coreProperties "
            'xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
            'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
            'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
            f"<dc:title>{_texto(self._titulo)}</dc:title><dc:subject>{_texto(self._assunto)}</dc:subject>"
            "<dc:language>pt-BR</dc:language>"
            f'<dcterms:created xsi:type="dcterms:W3CDTF">{agora}</dcterms:created>'
            f'<dcterms:modified xsi:type="dcterms:W3CDTF">{agora}</dcterms:modified></cp:coreProperties>'
        )


def _chave_da_fonte(nome: str) -> str:
    """GUID da fonte embutida, sempre o mesmo para a mesma fonte."""
    return "{" + str(uuid.uuid5(uuid.NAMESPACE_URL, f"relatorio-embu/fonte/{nome}")).upper() + "}"


def ofuscar_fonte(dados: bytes, chave: str) -> bytes:
    """Os 32 primeiros bytes com XOR da chave (os bytes do GUID, do último ao primeiro), como o padrão manda.
    Aplicada de novo, devolve a fonte original."""
    xor = bytes.fromhex(chave.strip("{}").replace("-", ""))[::-1]
    return bytes(byte ^ xor[i % 16] for i, byte in enumerate(dados[:32])) + dados[32:]


@lru_cache(maxsize=None)
def _fonte_ofuscada(caminho: Path, chave: str) -> bytes:
    return ofuscar_fonte(caminho.read_bytes(), chave)


def _tipos_de_conteudo(cabecalhos: list[str]) -> str:
    sobrescritos = {
        "/word/document.xml": _TIPO_WORD + "document.main+xml",
        "/word/styles.xml": _TIPO_WORD + "styles+xml",
        "/word/settings.xml": _TIPO_WORD + "settings+xml",
        "/word/fontTable.xml": _TIPO_WORD + "fontTable+xml",
        "/docProps/core.xml": "application/vnd.openxmlformats-package.core-properties+xml",
        **{f"/{nome}": _TIPO_WORD + "header+xml" for nome in cabecalhos},
    }
    return (
        f'{_INICIO_DO_XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="jpeg" ContentType="image/jpeg"/>'
        '<Default Extension="png" ContentType="image/png"/>'
        '<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/>'
        + "".join(f'<Override PartName="{nome}" ContentType="{tipo}"/>' for nome, tipo in sobrescritos.items())
        + "</Types>"
    )


_RELACOES_DO_PACOTE = (
    f'{_INICIO_DO_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    f'<Relationship Id="rId1" Type="{_RELACAO}officeDocument" Target="word/document.xml"/>'
    f'<Relationship Id="rId2" Type="{_RELACAO_PROPRIEDADES}" Target="docProps/core.xml"/></Relationships>'
)

# embedTrueTypeFonts: o Word mantém as fontes dentro do arquivo quando alguém salva o documento.
# compatibilityMode 15: o documento abre no modo normal do Word, não no "Modo de Compatibilidade".
_CONFIGURACOES = (
    f'{_INICIO_DO_XML}<w:settings xmlns:w="{W}"><w:zoom w:percent="100"/><w:embedTrueTypeFonts/>'
    '<w:defaultTabStop w:val="708"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat>'
    + "".join(
        f'<w:compatSetting w:name="{nome}" w:uri="{_COMPATIBILIDADE}" w:val="{valor}"/>'
        for nome, valor in (
            ("compatibilityMode", 15),
            ("overrideTableStyleFontSizeAndJustification", 1),
            ("enableOpenTypeFeatures", 1),
            ("doNotFlipMirrorIndents", 1),
            ("differentiateMultirowTableHeaders", 1),
        )
    )
    + '</w:compat><w:decimalSymbol w:val=","/><w:listSeparator w:val=";"/></w:settings>'
)
