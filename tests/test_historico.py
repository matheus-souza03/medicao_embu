import base64
from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from docx.oxml.ns import qn
from lxml import etree

from relatorio import documento, historico, servidor
from relatorio.pedido import ErroPedido, ler_pedido
from relatorio.word import ofuscar_fonte
from tests.auxiliares import corpo


def pedido(**mudancas):
    return {
        "nome_arquivo": "Total de materiais usados",
        "cidade": "Embu-Guaçu – SP",
        "periodo": {"inicio": "01/11/2026", "fim": "07/12/2026"},
        "materiais": [
            {"material": "Relé fotoelétrico", "unidade": "un", "quantidade": 1234},
            {"material": "Cabo de cobre", "unidade": "m", "quantidade": 3.75},
        ],
        **mudancas,
    }


def test_documento_tem_so_duas_colunas_e_mesmo_layout_do_saldo():
    dados = historico.gerar_historico(historico.ler_pedido_historico(pedido()))
    doc = Document(BytesIO(dados))
    saldo_bytes = documento.gerar_saldo(ler_pedido(corpo()))
    saldo = Document(BytesIO(saldo_bytes))
    assert [p.text for p in doc.paragraphs][:2] == ["Total de materiais usados", "Embu-Guaçu – SP · 01/11/2026 a 07/12/2026"]
    assert len(doc.tables) == 1
    assert [[c.text for c in linha.cells] for linha in doc.tables[0].rows] == [
        ["Material", "Quantidade histórica utilizada"],
        ["Relé fotoelétrico", "1.234 un"], ["Cabo de cobre", "3,75 m"],
    ]
    for atributo in ("page_width", "page_height", "top_margin", "left_margin", "right_margin", "header_distance"):
        assert getattr(doc.sections[0], atributo) == getattr(saldo.sections[0], atributo)
    assert doc.tables[0].rows[0]._tr.trPr.find(qn("w:tblHeader")) is not None
    assert doc.tables[0].rows[1].height == saldo.tables[0].rows[1].height
    assert doc.tables[0].rows[1].cells[0].paragraphs[0].runs[0].font.color.rgb == saldo.tables[0].rows[1].cells[0].paragraphs[0].runs[0].font.color.rgb
    # Mesmos recursos embutidos (logo do cabeçalho e arquivos das fontes).
    with ZipFile(BytesIO(dados)) as novo, ZipFile(BytesIO(saldo_bytes)) as antigo:
        recursos = [n for n in antigo.namelist() if n.startswith("word/media/")]
        assert recursos
        for nome in recursos:
            assert novo.read(nome) == antigo.read(nome)
        def fontes(zip_):
            tabela_ = etree.fromstring(zip_.read("word/fontTable.xml"))
            relacoes = etree.fromstring(zip_.read("word/_rels/fontTable.xml.rels"))
            destinos = {r.get("Id"): r.get("Target") for r in relacoes}
            return {f.get(qn("w:name")): ofuscar_fonte(
                zip_.read("word/" + destinos[f.find(qn("w:embedRegular")).get(qn("r:id"))]),
                f.find(qn("w:embedRegular")).get(qn("w:fontKey")),
            ) for f in tabela_ if f.find(qn("w:embedRegular")) is not None}
        assert fontes(novo) == fontes(antigo)


def test_nomes_compridos_e_muitos_materiais_mantem_linhas_e_cabecalho_repetido():
    materiais = [{"material": ("Material com descrição longa " * 8) + str(i), "quantidade": i, "unidade": "un"} for i in range(100)]
    doc = Document(BytesIO(historico.gerar_historico(historico.ler_pedido_historico(pedido(materiais=materiais)))))
    assert len(doc.tables[0].rows) == 101
    assert doc.tables[0].rows[1].height.pt > documento.PASSO_SALDO
    assert doc.tables[0].rows[0]._tr.trPr.find(qn("w:tblHeader")) is not None


@pytest.mark.parametrize("materiais", [[], [None], [{"material": "Cabo", "quantidade": None, "unidade": "m"}],
    [{"material": "Cabo", "quantidade": float("nan"), "unidade": "m"}],
    [{"material": "Cabo", "quantidade": True, "unidade": "m"}],
    [{"material": "Cabo", "quantidade": 1e10, "unidade": "m"}],
    [{"material": "x" * 301, "quantidade": 1, "unidade": "m"}],
    [{"material": "Cabo", "quantidade": 1, "unidade": "m"}] * 501])
def test_valida_selecao_e_quantidades(materiais):
    with pytest.raises(ErroPedido):
        historico.ler_pedido_historico(pedido(materiais=materiais))


def test_endpoint_gera_apenas_historico_sem_baixar_fotos(monkeypatch):
    monkeypatch.setenv("CHAVE_GERADOR", "teste")

    def nao_baixar(*args):
        pytest.fail("O histórico não deve baixar fotos")

    cliente = servidor.criar_app(baixar=nao_baixar).test_client()
    resposta = cliente.post("/gerar-historico", json=pedido(), headers={"X-Chave": "teste"})
    assert resposta.status_code == 200
    resultado = resposta.get_json()
    assert set(resultado) == {"ok", "nome_arquivo", "docx_base64"}
    doc = Document(BytesIO(base64.b64decode(resultado["docx_base64"])))
    assert doc.tables[0].rows[1].cells[1].text == "1.234 un"
    assert cliente.get("/").get_json() == {"ok": True, "servico": "relatorio-embu"}


@pytest.mark.parametrize("chave", [None, "", "errada"])
def test_endpoint_exige_mesma_chave_do_gerador(monkeypatch, chave):
    monkeypatch.setenv("CHAVE_GERADOR", "teste")
    cliente = servidor.criar_app().test_client()
    resposta = cliente.post("/gerar-historico", json=pedido(), headers={"X-Chave": chave} if chave else {})
    assert resposta.status_code == 403
    assert resposta.get_json() == {"ok": False, "erro": "Acesso negado."}


def test_endpoint_pedido_invalido_e_grande_demais(monkeypatch):
    monkeypatch.setenv("CHAVE_GERADOR", "teste")
    cliente = servidor.criar_app().test_client()
    for valor in [pedido(materiais=[]), [1, 2], {"nome_arquivo": "x" * (6 * 1024 * 1024)}]:
        resposta = cliente.post("/gerar-historico", json=valor, headers={"X-Chave": "teste"})
        assert resposta.status_code == 400
        assert resposta.get_json()["erro"].startswith("Pedido inválido:")
