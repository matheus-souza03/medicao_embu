import base64
from io import BytesIO

from docx import Document
from docx.oxml.ns import qn
import pytest

from relatorio import diario, documento, servidor
from relatorio.pedido import ErroPedido, ler_pedido
from tests.auxiliares import corpo


def pedido(**mudancas):
    return {
        "nome_arquivo": "Relatório diário de materiais - 10-12-2026",
        "cidade": "Embu-Guaçu – SP",
        "data": "2026-12-10",
        "materiais": [
            {"material": "Relé fotoelétrico", "unidade": "un", "quantidade": 12},
            {"material": "Cabo de cobre", "unidade": "m", "quantidade": 3.75},
            {"material": "Material sem uso", "unidade": "un", "quantidade": 0},
        ],
        **mudancas,
    }


def test_documento_diario_tem_data_somente_materiais_usados_e_estilo_do_saldo():
    doc = Document(BytesIO(diario.gerar_diario(diario.ler_pedido_diario(pedido()))))
    saldo = Document(BytesIO(documento.gerar_saldo(ler_pedido(corpo()))))
    assert [p.text for p in doc.paragraphs][:2] == [
        "Relatório diário de materiais", "Embu-Guaçu – SP · 10/12/2026",
    ]
    assert len(doc.tables) == 1
    assert [[c.text for c in linha.cells] for linha in doc.tables[0].rows] == [
        ["Material", "Quantidade utilizada"], ["Relé fotoelétrico", "12 un"], ["Cabo de cobre", "3,75 m"],
    ]
    assert doc.tables[0].rows[0]._tr.trPr.find(qn("w:tblHeader")) is not None
    for atributo in ("page_width", "page_height", "top_margin", "left_margin", "right_margin", "header_distance"):
        assert getattr(doc.sections[0], atributo) == getattr(saldo.sections[0], atributo)
    assert doc.tables[0].rows[1].height == saldo.tables[0].rows[1].height
    assert doc.tables[0].rows[1].cells[0].paragraphs[0].runs[0].font.name == saldo.tables[0].rows[1].cells[0].paragraphs[0].runs[0].font.name
    assert doc.tables[0].rows[1].cells[0].paragraphs[0].runs[0].font.color.rgb == saldo.tables[0].rows[1].cells[0].paragraphs[0].runs[0].font.color.rgb


@pytest.mark.parametrize("data", ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"])
def test_aceita_segunda_a_sexta(data):
    assert diario.ler_pedido_diario(pedido(data=data)).materiais


@pytest.mark.parametrize("data", ["2026-12-12", "2026-12-13", "2026-02-30", "2026-13-01", "20261210", "10/12/2026", "", None, True])
def test_recusa_fim_de_semana_e_datas_invalidas(data):
    with pytest.raises(ErroPedido):
        diario.ler_pedido_diario(pedido(data=data))


@pytest.mark.parametrize("materiais", [[], [{"material": "Cabo", "unidade": "m", "quantidade": 0}],
    [{"material": "Cabo", "unidade": "m", "quantidade": -1}],
    [{"material": "Cabo", "unidade": "m", "quantidade": "3"}],
    [{"material": "Cabo", "unidade": "m", "quantidade": float("nan")}],
    [{"material": "Cabo", "unidade": "m", "quantidade": True}]])
def test_recusa_pedido_sem_consumo_ou_quantidade_invalida(materiais):
    with pytest.raises(ErroPedido):
        diario.ler_pedido_diario(pedido(materiais=materiais))


def test_endpoint_diario_gera_word_sem_buscar_fotos(monkeypatch):
    monkeypatch.setenv("CHAVE_GERADOR", "teste")

    def nao_baixar(*args):
        pytest.fail("O diário não deve baixar fotos")

    cliente = servidor.criar_app(baixar=nao_baixar).test_client()
    resposta = cliente.post("/gerar-diario", json=pedido(), headers={"X-Chave": "teste"})
    assert resposta.status_code == 200
    dados = resposta.get_json()
    assert set(dados) == {"ok", "nome_arquivo", "docx_base64"}
    assert dados["ok"] is True
    doc = Document(BytesIO(base64.b64decode(dados["docx_base64"])))
    assert doc.paragraphs[0].text == "Relatório diário de materiais"
    assert doc.tables[0].rows[-1].cells[-1].text == "3,75 m"
    assert len(doc.tables[0].rows) == 3


@pytest.mark.parametrize("chave", [None, "", "errada"])
def test_endpoint_exige_chave(monkeypatch, chave):
    monkeypatch.setenv("CHAVE_GERADOR", "teste")
    cliente = servidor.criar_app().test_client()
    resposta = cliente.post("/gerar-diario", json=pedido(), headers={"X-Chave": chave} if chave else {})
    assert resposta.status_code == 403


def test_endpoint_diario_pedido_invalido_grande_demais_e_falha_na_geracao(monkeypatch):
    monkeypatch.setenv("CHAVE_GERADOR", "teste")
    cliente = servidor.criar_app().test_client()
    for valor in [[1], pedido(data="2026-12-12"), pedido(materiais=[]), {"texto": "x" * (6 * 1024 * 1024)}]:
        resposta = cliente.post("/gerar-diario", json=valor, headers={"X-Chave": "teste"})
        assert resposta.status_code == 400

    def falhar(_pedido):
        raise RuntimeError("Erro de teste")

    monkeypatch.setattr(diario, "gerar_diario", falhar)
    resposta = cliente.post("/gerar-diario", json=pedido(), headers={"X-Chave": "teste"})
    assert resposta.status_code == 500
    assert "Erro de teste" not in resposta.get_json()["erro"]
