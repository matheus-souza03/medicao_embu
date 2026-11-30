"""Os dois documentos do Word: o relatório fotográfico (capa e páginas dos serviços) e o saldo de materiais.

Aqui se confere o conteúdo do .docx (textos, fontes, cores, fotos, tabelas, páginas). Onde cada coisa cai
na página, como o Word mostra, é conferido em test_libreoffice.py.
"""

import io

import pytest
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_ROW_HEIGHT_RULE
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml.ns import qn
from docx.table import Table
from lxml import etree
from PIL import Image

from relatorio import documento as doc
from relatorio.documento import (
    ARQUIVOS_DAS_FONTES,
    MEDIA,
    PASTA_RECURSOS,
    REGULAR,
    SEMINEGRITO,
    TABULAR,
    TITULO,
    formatar_numero,
    gerar_relatorio,
    gerar_saldo,
    subtitulo_da_capa,
    texto_da_quantidade,
    titulo_em_linhas,
)
from relatorio.imagens import ErroFoto
from relatorio.pedido import Material, ler_pedido
from relatorio.word import ofuscar_fonte
from tests.auxiliares import (
    abrir_docx,
    corpo,
    formato,
    foto_jpeg,
    imagens,
    material,
    paginas,
    parte_do_zip,
    partes,
    propriedade,
    saldo,
    servico,
    tabelas,
    tem,
    texto_de,
    trecho,
    trechos,
)

TEXTO, SECUNDARIO, NEGATIVO = "0F2522", "5B6763", "A5251D"
SEM_FOTO = "foto não encontrada no Google Drive (apagada ou sem acesso)"
MUITOS_MATERIAIS = [material(f"Material número {n} com um nome comprido para a tabela", n, "un") for n in range(1, 11)]


def gerar(corpo_: dict, fotos: dict | None = None):
    """O relatório do pedido (documento do python-docx, as páginas e os bytes). As fotos vêm do dicionário
    (ID -> JPEG); as que não estão nele faltam."""
    fotos = fotos or {}

    def obter(servico_, momento, indice):
        ids = servico_.fotos_antes if momento == "antes" else servico_.fotos_depois
        return fotos.get(ids[indice], ErroFoto(SEM_FOTO)) if indice < len(ids) else ErroFoto(SEM_FOTO)

    dados, quantas = gerar_relatorio(ler_pedido(corpo_), obter)
    documento = abrir_docx(dados)
    grupos = paginas(documento)
    assert len(grupos) == quantas  # o número de páginas que o gerador informa é o do documento
    return documento, grupos, dados


def gerar_o_saldo(saldos: list[dict]):
    dados = gerar_saldo(ler_pedido(corpo([servico()], saldos)))
    documento = abrir_docx(dados)
    return documento, paginas(documento), dados


def fotos_de(*servicos_, largura=300, altura=400) -> dict:
    return {i: foto_jpeg(largura, altura) for s in servicos_ for m in ("antes", "depois") for i in s[f"fotos_{m}"]}


def tabela(documento, elemento) -> Table:
    return Table(elemento, documento)


def altura(linha) -> float:
    return linha.height.pt


def fundo_da_pagina(grupo, documento) -> float:
    """Onde termina a tabela de materiais da página, pelas alturas fixas (como o gerador calcula)."""
    fotos, materiais = (tabela(documento, t) for t in tabelas(grupo))
    rotulo = doc.TOPO_FOTOS + altura(fotos.rows[1]) + doc.DO_FUNDO_DAS_FOTOS_AO_ROTULO
    return rotulo + doc.DO_ROTULO_A_LINHA_DO_CABECALHO + sum(altura(linha) for linha in materiais.rows[1:])


# ---------------------------------------------------------------------------------------------------
# Páginas e arquivo


def test_uma_capa_e_uma_pagina_por_servico_sem_o_saldo():
    servicos = [servico(linha=n) for n in range(2, 7)]
    documento, grupos, _ = gerar(corpo(servicos), fotos_de(*servicos))
    assert len(grupos) == 1 + 5
    assert "Relatório fotográfico" in texto_de(grupos[0])
    for numero, servico_ in enumerate(servicos, start=1):
        assert servico_["endereco"] in texto_de(grupos[numero])
    tudo = texto_de(list(documento.element.body))
    assert "Saldo" not in tudo and "Disponibilizado" not in tudo  # o saldo vai em outro documento


def test_sem_servicos_so_a_capa():
    _, grupos, _ = gerar(corpo(servicos=[]))
    assert len(grupos) == 1


def test_propriedades_do_arquivo():
    documento, _, dados = gerar(corpo())
    propriedades = documento.core_properties
    assert propriedades.title == "Relatório fotográfico 03-11-2026 a 22-11-2026"
    assert propriedades.subject == "Embu-Guaçu – SP · 03/11/2026 a 22/11/2026"
    assert propriedades.author == "" and propriedades.language == "pt-BR"
    assert b"python-docx" not in parte_do_zip(dados, "docProps/core.xml")


def test_pagina_a4_margens_e_selo_no_cabecalho_menos_na_capa():
    documento, _, _ = gerar(corpo())
    secao = documento.sections[0]
    assert (secao.page_width.pt, secao.page_height.pt) == pytest.approx((595.3, 841.9))
    margens = (secao.top_margin, secao.right_margin, secao.bottom_margin, secao.left_margin, secao.header_distance)
    assert [m.pt for m in margens] == [105, 42, 18, 42, 42]
    assert secao.different_first_page_header_footer
    assert imagens(secao.first_page_header.part, [secao.first_page_header._element]) == []
    [selo] = imagens(secao.header.part, [secao.header._element])
    assert (selo["largura"], selo["altura"]) == (37, 37)
    assert selo["dados"] == doc.LOGO_SELO.read_bytes()


def test_fontes_barlow_embutidas_no_arquivo():
    _, _, dados = gerar(corpo([servico()]), fotos_de(servico()))
    tabela_de_fontes = etree.fromstring(parte_do_zip(dados, "word/fontTable.xml"))
    relacoes = etree.fromstring(parte_do_zip(dados, "word/_rels/fontTable.xml.rels"))
    destinos = {r.get("Id"): r.get("Target") for r in relacoes}
    fontes = {f.get(qn("w:name")): f.find(qn("w:embedRegular")) for f in tabela_de_fontes}
    assert set(fontes) == {REGULAR, TABULAR, MEDIA, TITULO}  # só as que o relatório usa
    for nome, embutida in fontes.items():
        guardada = parte_do_zip(dados, "word/" + destinos[embutida.get(qn("r:id"))])
        original = (PASTA_RECURSOS / "fontes" / ARQUIVOS_DAS_FONTES[nome]).read_bytes()
        assert guardada != original  # ofuscada, como o padrão manda
        assert ofuscar_fonte(guardada, embutida.get(qn("w:fontKey"))) == original
    assert b'Extension="odttf"' in parte_do_zip(dados, "[Content_Types].xml")
    configuracoes = parte_do_zip(dados, "word/settings.xml")
    assert b"<w:embedTrueTypeFonts/>" in configuracoes  # o Word mantém as fontes quando alguém salva


def test_abre_no_modo_normal_do_word():
    documento, _, _ = gerar(corpo())
    modo = documento.settings.element.find(f"{qn('w:compat')}/{qn('w:compatSetting')}[@{qn('w:name')}='compatibilityMode']")
    assert modo.get(qn("w:val")) == "15"  # sem o "Modo de Compatibilidade"


def test_numeros_tabulares_nas_tabelas():
    assert doc._largura("1", TABULAR, 11) == doc._largura("8", TABULAR, 11)  # todos os algarismos iguais
    assert doc._largura("1", SEMINEGRITO, 11) == doc._largura("4", SEMINEGRITO, 11)
    assert doc._largura("1", REGULAR, 11) < doc._largura("8", REGULAR, 11)  # fora das tabelas: os normais


def test_ofuscar_a_fonte_duas_vezes_devolve_a_original():
    original = bytes(range(64))
    chave = "{0D6F2C35-8A27-4F57-9B1A-3C2D4E5F6071}"
    ofuscada = ofuscar_fonte(original, chave)
    assert ofuscada[32:] == original[32:] and ofuscada[:32] != original[:32]
    assert ofuscada[0] == original[0] ^ 0x71 and ofuscada[16] == original[16] ^ 0x71  # o último byte da chave
    assert ofuscar_fonte(ofuscada, chave) == original


# ---------------------------------------------------------------------------------------------------
# Capa


def test_capa():
    documento, grupos, _ = gerar(corpo())
    capa = grupos[0]
    titulo = trecho(capa, "Relatório fotográfico")
    assert (titulo["fonte"], titulo["tamanho"], titulo["cor"], titulo["entre_letras"]) == (TITULO, 30, TEXTO, -0.25)
    assert formato(titulo["paragrafo"]).alignment == WD_ALIGN_PARAGRAPH.CENTER
    subtitulo = trecho(capa, "Embu-Guaçu – SP · 03/11/2026 a 22/11/2026")
    assert (subtitulo["fonte"], subtitulo["tamanho"], subtitulo["cor"]) == (REGULAR, 11, SECUNDARIO)
    assert formato(subtitulo["paragrafo"]).alignment == WD_ALIGN_PARAGRAPH.CENTER
    [logo] = imagens(documento.part, capa)
    assert logo["largura"] == pytest.approx(297) and logo["altura"] == pytest.approx(297 * 902 / 1109, abs=0.01)


def test_fundo_do_logo_da_capa_e_branco_puro():
    documento, grupos, _ = gerar(corpo())
    [logo] = imagens(documento.part, grupos[0])
    cantos = Image.open(io.BytesIO(logo["dados"])).convert("L")
    assert [cantos.getpixel(p) for p in ((0, 0), (cantos.width - 1, 0), (0, cantos.height - 1))] == [255, 255, 255]


@pytest.mark.parametrize(
    "cidade, inicio, fim, esperado",
    [
        ("Embu-Guaçu – SP", "03/11/2026", "22/11/2026", "Embu-Guaçu – SP · 03/11/2026 a 22/11/2026"),
        ("Embu-Guaçu – SP", "03/11/2026", "03/11/2026", "Embu-Guaçu – SP · 03/11/2026"),
        ("Embu-Guaçu – SP", "", "", "Embu-Guaçu – SP"),
        ("", "03/11/2026", "22/11/2026", "03/11/2026 a 22/11/2026"),
        ("Embu-Guaçu – SP", "03/11/2026", "", "Embu-Guaçu – SP · 03/11/2026"),
    ],
)
def test_subtitulo_da_capa(cidade, inicio, fim, esperado):
    assert subtitulo_da_capa(cidade, inicio, fim) == esperado


# ---------------------------------------------------------------------------------------------------
# Página do serviço


def test_textos_da_pagina_do_servico():
    servico_ = servico(materiais=[material(), material("Cabo de cobre PP 2 x 2,5 mm²", 2.5, "m")])
    documento, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    pagina = grupos[1]

    endereco = trecho(pagina, "Rua Barão de Vila Franca, 20 — Centro")
    assert (endereco["fonte"], endereco["tamanho"], endereco["cor"]) == (TITULO, 17.5, TEXTO)
    assert formato(endereco["paragrafo"]).page_break_before  # cada serviço começa numa página nova
    data = trecho(pagina, "18/11/2026")
    assert (data["fonte"], data["tamanho"], data["cor"]) == (REGULAR, 11, SECUNDARIO)
    for texto in ("Antes", "Depois", "Materiais utilizados"):
        rotulo = trecho(pagina, texto)
        assert (rotulo["fonte"], rotulo["tamanho"], rotulo["cor"]) == (MEDIA, 11, TEXTO)
    for texto in ("Material", "Qtd."):
        cabecalho = trecho(pagina, texto)
        assert (cabecalho["fonte"], cabecalho["tamanho"], cabecalho["cor"]) == (REGULAR, 9, SECUNDARIO)
    assert formato(trecho(pagina, "Qtd.")["paragrafo"]).alignment == WD_ALIGN_PARAGRAPH.RIGHT
    for texto in ("Lâmpada LED 58W", "Cabo de cobre PP 2 x 2,5 mm²", "1 un", "2,5 m"):
        valor = trecho(pagina, texto)
        assert (valor["fonte"], valor["tamanho"], valor["cor"]) == (TABULAR, 11, TEXTO)
    assert formato(trecho(pagina, "2,5 m")["paragrafo"]).alignment == WD_ALIGN_PARAGRAPH.RIGHT

    fotos, materiais = (tabela(documento, t) for t in tabelas(pagina))
    assert [c.text for c in fotos.rows[0].cells] == ["Antes", "", "Depois"]
    assert [[c.text for c in linha.cells] for linha in materiais.rows] == [
        ["Material", "Qtd."],
        ["Lâmpada LED 58W", "1 un"],
        ["Cabo de cobre PP 2 x 2,5 mm²", "2,5 m"],
    ]


def test_texto_com_altura_de_linha_exata():
    servico_ = servico()
    _, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    for texto, linha in (("Rua Barão de Vila Franca, 20 — Centro", 20), ("18/11/2026", 14), ("Lâmpada LED 58W", 14), ("Qtd.", 11)):
        paragrafo_ = formato(trecho(grupos[1], texto)["paragrafo"])
        assert paragrafo_.line_spacing_rule == WD_LINE_SPACING.EXACTLY and paragrafo_.line_spacing.pt == linha


def test_tabelas_com_colunas_fixas_e_linhas_que_nao_se_dividem():
    servico_ = servico(materiais=[material(), material(), material()])
    documento, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    fotos, materiais = tabelas(grupos[1])
    assert [int(c.get(qn("w:w"))) for c in fotos.iter(qn("w:gridCol"))] == [5000, 226, 5000]
    assert [int(c.get(qn("w:w"))) for c in materiais.iter(qn("w:gridCol"))] == [8426, 1800]
    for elemento in (fotos, materiais):
        assert propriedade(elemento, "w:tblPr/w:tblLayout", "w:type") == "fixed"
        assert all(tem(tr, "w:trPr/w:cantSplit") for tr in elemento.iter(qn("w:tr")))

    linhas = tabela(documento, materiais).rows
    cabecalho = linhas[0]
    assert cabecalho.height_rule == WD_ROW_HEIGHT_RULE.EXACTLY and tem(cabecalho._tr, "w:trPr/w:tblHeader")
    for celula_ in cabecalho.cells:
        assert propriedade(celula_._tc, "w:tcPr/w:tcBorders/w:bottom", "w:color") == "CED4D2"
        assert propriedade(celula_._tc, "w:tcPr/w:tcBorders/w:bottom", "w:sz") == "6"  # 0,75 ponto
    for linha in linhas[1:]:
        assert linha.height_rule == WD_ROW_HEIGHT_RULE.AT_LEAST and altura(linha) == pytest.approx(27.8)
        assert not tem(linha._tr, "w:trPr/w:tblHeader")
        for celula_ in linha.cells:
            assert propriedade(celula_._tc, "w:tcPr/w:tcBorders/w:bottom", "w:color") == "E5E9E8"


@pytest.mark.parametrize(
    "largura, altura_px, esperado",
    [
        (300, 400, (249.75, 333)),  # em pé (3:4): ocupa a caixa
        (400, 300, (250, 187.5)),  # deitada: a largura toda, no meio da altura
        (100, 400, (83.25, 333)),  # bem estreita: a altura toda, no meio da largura
    ],
)
def test_foto_inteira_no_meio_da_caixa(largura, altura_px, esperado):
    servico_ = servico()
    documento, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_, largura=largura, altura=altura_px))
    fotos = tabela(documento, tabelas(grupos[1])[0])
    caixas = fotos.rows[1]
    assert caixas.height_rule == WD_ROW_HEIGHT_RULE.EXACTLY and altura(caixas) == 334
    for celula_ in (caixas.cells[0], caixas.cells[2]):
        assert celula_.vertical_alignment == WD_CELL_VERTICAL_ALIGNMENT.CENTER
        assert propriedade(celula_._tc, "w:tcPr/w:shd", "w:fill") == "EEF2F1"
        [foto] = imagens(documento.part, [celula_._tc])
        assert (foto["largura"], foto["altura"]) == pytest.approx(esperado, abs=0.01)
        assert formato(celula_.paragraphs[0]._p).alignment == WD_ALIGN_PARAGRAPH.CENTER


def test_foto_entra_no_documento_como_veio():
    servico_ = servico()
    fotos = fotos_de(servico_)
    documento, grupos, _ = gerar(corpo([servico_]), fotos)
    da_pagina = imagens(documento.part, grupos[1])
    assert [f["dados"] for f in da_pagina] == [fotos[servico_["fotos_antes"][0]], fotos[servico_["fotos_depois"][0]]]
    assert [f["descricao"] for f in da_pagina] == ["Foto de antes", "Foto de depois"]


def test_foto_repetida_entra_uma_vez_so():
    a, b = servico(linha=2), servico(linha=3)
    fotos = {a["fotos_antes"][0]: foto_jpeg(cor="red"), a["fotos_depois"][0]: foto_jpeg(cor="blue")}
    b.update(fotos_antes=a["fotos_antes"], fotos_depois=a["fotos_depois"])
    _, _, dados = gerar(corpo([a, b]), fotos)
    assert len([nome for nome in partes(dados) if nome.startswith("word/media/")]) == 2 + 2  # selo, logo, 2 fotos


def test_foto_que_falta():
    servico_ = servico()
    documento, grupos, _ = gerar(corpo([servico_]), {servico_["fotos_antes"][0]: foto_jpeg()})  # a de depois falta
    pagina = grupos[1]
    aviso = trecho(pagina, "Foto não disponível")
    assert (aviso["fonte"], aviso["tamanho"], aviso["cor"]) == (REGULAR, 11, NEGATIVO)
    assert formato(aviso["paragrafo"]).alignment == WD_ALIGN_PARAGRAPH.CENTER
    [motivo] = [t for t in trechos(pagina) if t["tamanho"] == 9 and "Google" in t["texto"]]
    assert motivo["cor"] == SECUNDARIO and "\n" in motivo["texto"]  # em duas linhas de tamanho parecido
    assert motivo["texto"].replace("\n", " ") == "Foto não encontrada no Google\u00a0Drive (apagada ou sem acesso)."
    depois = tabela(documento, tabelas(pagina)[0]).rows[1].cells[2]
    [icone] = imagens(documento.part, [depois._tc])
    assert (icone["largura"], icone["altura"], icone["descricao"]) == (63, 54, "Foto não disponível")
    assert Image.open(io.BytesIO(icone["dados"])).mode == "RGBA"  # fundo transparente, sobre o cinza da caixa
    assert [f["descricao"] for f in imagens(documento.part, pagina)] == ["Foto de antes", "Foto não disponível"]


def test_foto_com_defeito_sai_como_foto_que_falta():
    servico_ = servico()
    _, grupos, _ = gerar(corpo([servico_]), {servico_["fotos_antes"][0]: b"isto nao e uma foto", servico_["fotos_depois"][0]: foto_jpeg()})
    assert "O arquivo não é uma foto válida." in texto_de(grupos[1]).replace("\n", " ")


def test_png_vai_como_esta_e_outros_formatos_viram_jpeg():
    servico_ = servico()
    png, gif = io.BytesIO(), io.BytesIO()
    Image.new("RGB", (40, 30), "red").save(png, "PNG")
    Image.new("RGB", (40, 30), "blue").save(gif, "GIF")
    fotos = {servico_["fotos_antes"][0]: png.getvalue(), servico_["fotos_depois"][0]: gif.getvalue()}
    documento, grupos, _ = gerar(corpo([servico_]), fotos)
    antes, depois = imagens(documento.part, grupos[1])
    assert antes["dados"] == png.getvalue()
    assert Image.open(io.BytesIO(depois["dados"])).format == "JPEG"


def test_fotos_a_mais_vao_numa_pagina_logo_depois_do_servico():
    servico_ = servico(fotos_antes=["antes-1-xxxxxx", "antes-2-xxxxxx", "antes-3-xxxxxx"], fotos_depois=["depois-1-xxxxx", "depois-2-xxxxx"])
    fotos = {i: foto_jpeg(400, 300, cor=cor) for i, cor in zip(servico_["fotos_antes"] + servico_["fotos_depois"], ("red", "green", "blue", "white", "black"))}
    documento, grupos, _ = gerar(corpo([servico_, servico(linha=3)]), {**fotos, **fotos_de(servico(linha=3))})
    assert len(grupos) == 1 + 2 + 1  # capa, o serviço e as fotos a mais, e o próximo serviço
    principal, a_mais, proximo = grupos[1:]
    assert [f["dados"] for f in imagens(documento.part, principal)] == [fotos["antes-1-xxxxxx"], fotos["depois-1-xxxxx"]]
    assert servico(linha=3)["endereco"] in texto_de(proximo)

    # A página das fotos a mais: o endereço e a data no alto e as fotos lado a lado, duas linhas por página.
    assert trecho(a_mais, servico_["endereco"])["fonte"] == TITULO and "18/11/2026" in texto_de(a_mais)
    assert formato(trecho(a_mais, servico_["endereco"])["paragrafo"]).page_break_before
    [tabela_] = tabelas(a_mais)
    linhas = tabela(documento, tabela_).rows
    assert [[c.text for c in linha.cells] for linha in linhas[0::2]] == [["Antes 2", "", "Depois 2"], ["Antes 3", "", ""]]
    for texto in ("Antes 2", "Depois 2", "Antes 3"):
        rotulo = trecho(a_mais, texto)
        assert (rotulo["fonte"], rotulo["tamanho"], rotulo["cor"]) == (MEDIA, 11, TEXTO)
    assert [(linha.height_rule, altura(linha)) for linha in linhas] == [
        (WD_ROW_HEIGHT_RULE.EXACTLY, 49), (WD_ROW_HEIGHT_RULE.EXACTLY, 284), (WD_ROW_HEIGHT_RULE.EXACTLY, 40), (WD_ROW_HEIGHT_RULE.EXACTLY, 284),
    ]
    assert doc.TOPO_FOTOS + 284 + 40 + 284 == doc.LIMITE_DE_BAIXO  # as duas linhas de fotos cabem até o limite
    da_pagina = imagens(documento.part, a_mais)
    assert [f["dados"] for f in da_pagina] == [fotos["antes-2-xxxxxx"], fotos["depois-2-xxxxx"], fotos["antes-3-xxxxxx"]]
    assert [f["descricao"] for f in da_pagina] == ["Foto 2 de antes", "Foto 2 de depois", "Foto 3 de antes"]
    assert [(f["largura"], f["altura"]) for f in da_pagina] == [(250, 187.5)] * 3  # deitadas: a largura toda
    vazia = linhas[3].cells[2]  # o "Depois 3" que não existe: sem a caixa cinza
    assert propriedade(vazia._tc, "w:tcPr/w:shd", "w:fill") is None and imagens(documento.part, [vazia._tc]) == []
    assert propriedade(linhas[3].cells[0]._tc, "w:tcPr/w:shd", "w:fill") == "EEF2F1"


def test_fotos_a_mais_vem_depois_da_continuacao_dos_materiais_e_a_que_falta_avisa():
    materiais = [material(f"Material {n:02d}", n, "un") for n in range(1, 21)]
    servico_ = servico(materiais=materiais, fotos_depois=["depois-1-xxxxx", "depois-2-xxxxx"])
    fotos = fotos_de(servico_)
    del fotos["depois-2-xxxxx"]  # sumiu do Drive
    documento, grupos, _ = gerar(corpo([servico_]), fotos)
    assert len(grupos) == 1 + 3
    assert "Materiais utilizados (continuação)" in texto_de(grupos[2])
    a_mais = grupos[3]
    assert [c.text for c in tabela(documento, tabelas(a_mais)[0]).rows[0].cells] == ["", "", "Depois 2"]
    assert trecho(a_mais, "Foto não disponível")["cor"] == NEGATIVO


def test_mais_de_duas_linhas_de_fotos_a_mais_continuam_em_outra_pagina():
    ids = [f"antes-{n}-xxxxxxx" for n in range(1, 6)]  # o app manda até 3, mas o gerador não depende disso
    servico_ = servico(fotos_antes=ids)
    documento, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    assert len(grupos) == 1 + 1 + 2
    rotulos = [[c.text for c in linha.cells][0] for g in grupos[2:] for linha in tabela(documento, tabelas(g)[0]).rows[0::2]]
    assert rotulos == ["Antes 2", "Antes 3", "Antes 4", "Antes 5"]


def test_com_o_endereco_em_duas_linhas_as_fotos_a_mais_diminuem_para_caber():
    titulo = titulo_em_linhas(
        "Estrada Municipal Engenheiro Marcílio Fernandes de Albuquerque Cavalcanti Neto, 2.875 — Jardim Santa Tereza"
    )
    assert titulo.desce == 20 and doc.altura_das_fotos_a_mais(titulo) == 274
    assert doc.altura_das_fotos_a_mais(titulo_em_linhas("Rua A, 1")) == 284


def test_endereco_longo_quebra_em_duas_linhas():
    endereco = (
        "Estrada Municipal Engenheiro Marcílio Fernandes de Albuquerque Cavalcanti Neto, 2.875 — "
        "Jardim Santa Tereza do Vale Verde"
    )
    titulo = titulo_em_linhas(endereco)
    assert len(titulo.linhas) == 2 and titulo.tamanho == 17.5 and titulo.desce == 20 and titulo.texto == endereco
    servico_ = servico(endereco=endereco)
    _, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    paragrafo_ = formato(trecho(grupos[1], endereco)["paragrafo"])
    assert paragrafo_.line_spacing.pt == 20 and paragrafo_.space_after.pt == 0  # o Word quebra a linha sozinho


def test_endereco_enorme_diminui_a_fonte_e_por_fim_corta():
    medio = titulo_em_linhas("Rua " + "Engenheiro Marcílio Fernandes de Albuquerque " * 3 + "Cavalcanti Neto, 2.875 — Jardim Santa Tereza")
    assert len(medio.linhas) == 2 and 13 <= medio.tamanho < 17.5
    enorme = titulo_em_linhas("Rua " + "Engenheiro Marcílio Fernandes " * 12)
    assert len(enorme.linhas) == 2 and enorme.tamanho == 13 and enorme.linhas[1].endswith("…")
    assert enorme.texto == " ".join(enorme.linhas)
    curto = titulo_em_linhas("Rua A, 10 — Centro")
    assert curto.linhas == ["Rua A, 10 — Centro"] and curto.tamanho == 17.5 and curto.desce == 0

    # Com a fonte menor, a 1ª linha do título ocupa a mesma altura: o resto da página fica no lugar.
    servico_ = servico(endereco="Rua " + "Engenheiro Marcílio Fernandes " * 12)
    _, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    titulo = trecho(grupos[1], enorme.texto)
    paragrafo_ = formato(titulo["paragrafo"])
    assert titulo["tamanho"] == 13
    assert paragrafo_.line_spacing.pt + paragrafo_.space_after.pt == pytest.approx(20)


def test_sem_endereco():
    servico_ = servico(endereco="")
    _, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    assert trecho(grupos[1], "Endereço não informado")["cor"] == SECUNDARIO


def test_muitos_materiais_diminuem_as_fotos():
    servico_ = servico(materiais=MUITOS_MATERIAIS)
    documento, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    assert len(grupos) == 2  # nada vai para outra página
    fotos = tabela(documento, tabelas(grupos[1])[0])
    assert 220 <= altura(fotos.rows[1]) < 334
    assert fundo_da_pagina(grupos[1], documento) == pytest.approx(doc.LIMITE_DE_BAIXO, abs=0.05)  # o necessário


def test_materiais_demais_continuam_em_outra_pagina():
    materiais = [material(f"Material {n:02d}", n, "un") for n in range(1, 21)]
    servico_ = servico(materiais=materiais)
    documento, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    assert len(grupos) == 1 + 2
    primeira, continuacao = grupos[1], grupos[2]
    assert altura(tabela(documento, tabelas(primeira)[0]).rows[1]) == 220  # primeiro as fotos diminuem até 220
    assert fundo_da_pagina(primeira, documento) <= doc.LIMITE_DE_BAIXO
    nomes = [t["texto"] for pagina in (primeira, continuacao) for t in trechos(pagina) if t["texto"].startswith("Material ")]
    assert nomes == [m["nome"] for m in materiais]  # todos, na ordem, uma vez só
    texto = texto_de(continuacao)
    assert "Materiais utilizados (continuação)" in texto and servico_["endereco"] in texto and "18/11/2026" in texto
    assert "Qtd." in texto and imagens(documento.part, continuacao) == []  # sem as fotos
    [tabela_continuacao] = tabelas(continuacao)
    assert tabela(documento, tabela_continuacao).rows[0].cells[0].text == "Material"


def test_nome_de_material_comprido_quebra_e_a_linha_cresce():
    nome = ("Armação secundária pesada com um estribo e isolador roldana " * 3).strip()
    linhas = len(doc.quebrar_linhas(nome, TABULAR, 11, doc.LARGURA_DO_NOME))
    assert linhas >= 2
    servico_ = servico(materiais=[material(nome, 2), material("Fita isolante", 1, "rl")])
    documento, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    tabela_ = tabela(documento, tabelas(grupos[1])[1])
    assert tabela_.rows[1].cells[0].text == nome  # o texto inteiro: o Word quebra as linhas
    assert altura(tabela_.rows[1]) == pytest.approx(27.8 + 14 * (linhas - 1))
    assert altura(tabela_.rows[2]) == pytest.approx(27.8)


def test_quantidades_e_sem_material():
    servico_ = servico(materiais=[material(quantidade=None), material("Cabo", 1200, "m"), material("Fita isolante", 3, "rl")])
    _, grupos, _ = gerar(corpo([servico_]), fotos_de(servico_))
    assert {"—", "1.200 m", "3 rl"} <= {t["texto"] for t in trechos(grupos[1])}

    vazio = servico(materiais=[])
    _, grupos, _ = gerar(corpo([vazio]), fotos_de(vazio))
    assert trecho(grupos[1], "Nenhum material informado.")["cor"] == SECUNDARIO


def test_textos_com_simbolos_e_letras_estranhas():
    servico_ = servico(endereco="Rua <A> & \"B\" 🌻\ud800, 10 — Centro")  # \ud800: metade de emoji solta
    _, grupos, dados = gerar(corpo([servico_]), fotos_de(servico_))
    assert trecho(grupos[1], "Rua <A> & \"B\" 🌻, 10 — Centro")  # o Word mostra o emoji com outra fonte
    etree.fromstring(parte_do_zip(dados, "word/document.xml"))  # XML válido


# ---------------------------------------------------------------------------------------------------
# Saldo de materiais (documento à parte)


def test_saldo_e_um_documento_a_parte():
    documento, grupos, dados = gerar_o_saldo([saldo(), saldo("Fita isolante", "rl", 10, 4)])
    assert documento.core_properties.title == "Relatório fotográfico 03-11-2026 a 22-11-2026 - saldo de materiais"
    assert len(grupos) == 1
    pagina = grupos[0]
    titulo = trecho(pagina, "Saldo de materiais")
    assert (titulo["fonte"], titulo["tamanho"], titulo["cor"]) == (TITULO, 17.5, TEXTO)
    assert not formato(titulo["paragrafo"]).page_break_before
    periodo = trecho(pagina, "Embu-Guaçu – SP · 03/11/2026 a 22/11/2026")
    assert (periodo["fonte"], periodo["tamanho"], periodo["cor"]) == (REGULAR, 11, SECUNDARIO)
    for texto, alinhamento in (("Material", None), ("Unid.", None), ("Disponibilizado", WD_ALIGN_PARAGRAPH.RIGHT), ("Utilizado", WD_ALIGN_PARAGRAPH.RIGHT)):
        cabecalho = trecho(pagina, texto)
        assert (cabecalho["fonte"], cabecalho["tamanho"], cabecalho["cor"]) == (REGULAR, 9, SECUNDARIO)
        assert formato(cabecalho["paragrafo"]).alignment == alinhamento
    cabecalho = trecho(pagina, "Saldo")
    assert (cabecalho["fonte"], cabecalho["tamanho"], cabecalho["cor"]) == (MEDIA, 9, TEXTO)

    tabela_ = tabela(documento, tabelas(pagina)[0])
    assert [[c.text for c in linha.cells] for linha in tabela_.rows] == [
        ["Material", "Unid.", "Disponibilizado", "Utilizado", "Saldo"],
        ["Lâmpada LED 58W", "un", "10", "3", "7"],
        ["Fita isolante", "rl", "10", "4", "6"],
    ]
    assert trecho(pagina, "rl")["cor"] == SECUNDARIO
    assert [altura(linha) for linha in tabela_.rows[1:]] == pytest.approx([29.5, 29.5])
    secao = documento.sections[0]
    assert not secao.different_first_page_header_footer  # o selo em todas as páginas
    assert len(imagens(secao.header.part, [secao.header._element])) == 1
    assert imagens(documento.part, pagina) == []
    tabela_de_fontes = etree.fromstring(parte_do_zip(dados, "word/fontTable.xml"))
    assert {f.get(qn("w:name")) for f in tabela_de_fontes} == {REGULAR, TABULAR, MEDIA, TITULO, SEMINEGRITO}


def test_saldo_positivo_zero_e_negativo():
    saldos = [
        saldo("Positivo", "un", 10, 3),
        saldo("Zero", "un", 20, 20),
        saldo("Negativo", "un", 2, 4),
        saldo("Cabo de cobre PP 2 x 2,5 mm²", "m", 400, 342.5),
        saldo("Cabo de alumínio isolado 25 mm² – duplex", "m", 4200, 30.75),
        {"material": "Arredondado", "unidade": "m", "disponibilizado": 0.1, "utilizado": 0.2, "saldo": 0.1 + 0.2},
        {"material": "Quase zero", "unidade": "m", "disponibilizado": 1, "utilizado": 1.001, "saldo": -0.001},
    ]
    documento, grupos, _ = gerar_o_saldo(saldos)
    linhas = tabela(documento, tabelas(grupos[0])[0]).rows[1:]
    valores = [trechos([linha.cells[4]._tc])[0] for linha in linhas]
    assert [v["texto"] for v in valores] == ["7", "0", "−2", "57,5", "4.169,25", "0,3", "0"]
    assert [v["cor"] for v in valores] == [TEXTO, SECUNDARIO, NEGATIVO, TEXTO, TEXTO, TEXTO, SECUNDARIO]
    assert all(v["fonte"] == SEMINEGRITO for v in valores)  # "−" é o sinal de menos (U+2212), não o hífen
    assert "-2" not in texto_de(grupos[0])
    assert {"4.200", "30,75", "342,5"} <= {t["texto"] for t in trechos(grupos[0])}


def test_saldo_vazio():
    documento, grupos, _ = gerar_o_saldo([])
    nenhum = trecho(grupos[0], "Nenhum material neste relatório.")
    assert nenhum["cor"] == SECUNDARIO
    [_, vazia] = tabela(documento, tabelas(grupos[0])[0]).rows
    assert propriedade(vazia.cells[0]._tc, "w:tcPr/w:gridSpan") == "5"  # a linha toda


def test_nome_comprido_no_saldo_quebra():
    documento, grupos, _ = gerar_o_saldo([saldo("Armação secundária pesada com um estribo e isolador roldana"), saldo("Fita isolante", "rl")])
    linhas = tabela(documento, tabelas(grupos[0])[0]).rows
    assert [altura(linha) for linha in linhas[1:]] == pytest.approx([29.5 + 14, 29.5])
    material_ = linhas[1].cells[0]
    assert formato(material_.paragraphs[0]._p).right_indent.pt == pytest.approx(12.6)  # quebra em 235 pontos


def test_saldo_comprido_repete_o_cabecalho_em_cada_pagina():
    saldos = [saldo(f"Material {n:02d}", "un", 100, n) for n in range(1, 41)]
    documento, grupos, _ = gerar_o_saldo(saldos)
    [tabela_] = tabelas(grupos[0])
    linhas = list(tabela_.iter(qn("w:tr")))
    assert len(linhas) == 1 + 40  # uma tabela só: o Word passa para a página seguinte o que não couber
    assert tem(linhas[0], "w:trPr/w:tblHeader") and not any(tem(tr, "w:trPr/w:tblHeader") for tr in linhas[1:])
    assert all(tem(tr, "w:trPr/w:cantSplit") for tr in linhas)


# ---------------------------------------------------------------------------------------------------
# Números


@pytest.mark.parametrize(
    "valor, texto",
    [
        (4200, "4.200"),
        (2.5, "2,5"),
        (0.75, "0,75"),
        (3.0, "3"),
        (12.50, "12,5"),
        (-2, "−2"),
        (-1234.5, "−1.234,5"),
        (0.1 + 0.2, "0,3"),
        (1234567.891, "1.234.567,89"),
        (2.675, "2,68"),
        (-0.001, "0"),
        (-0.0, "0"),
        (1e-07, "0"),
        (0, "0"),
    ],
)
def test_formatar_numero(valor, texto):
    assert formatar_numero(valor) == texto


@pytest.mark.parametrize(
    "quantidade, unidade, texto",
    [(1, "un", "1 un"), (2.5, "m", "2,5 m"), (3, "rl", "3 rl"), (None, "un", "—"), (2, "", "2"), (1500, "m", "1.500 m")],
)
def test_texto_da_quantidade(quantidade, unidade, texto):
    assert texto_da_quantidade(Material("Qualquer", quantidade, unidade)) == texto
