import math

import pytest

from relatorio.pedido import ErroPedido, LinhaDeSaldo, Material, ler_pedido, limpar_texto
from tests.auxiliares import corpo, material, saldo, servico


def test_pedido_do_contrato_vira_dataclasses():
    exemplo = {
        "nome_arquivo": "Relatório fotográfico 03-11-2026 a 22-11-2026",
        "cidade": "Embu-Guaçu – SP",
        "periodo": {"inicio": "03/11/2026", "fim": "22/11/2026"},
        "servicos": [
            {
                "linha": 5,
                "endereco": "Rua Barão de Vila Franca, 120 — Centro",
                "data": "18/11/2026",
                "fotos_antes": ["1AbCdEfGhIjKlMnOp", "2AbCdEfGhIjKlMnOp"],
                "fotos_depois": ["1XyZ_-0123456789"],
                "materiais": [
                    {"nome": "Lâmpada LED 58W", "quantidade": 1, "unidade": "un"},
                    {"nome": "Cabo de cobre PP 2 x 2,5 mm²", "quantidade": 2.5, "unidade": "m"},
                ],
            }
        ],
        "saldo": [{"material": "Lâmpada LED 58W", "unidade": "un", "disponibilizado": 0, "utilizado": 3, "saldo": -3}],
        "campo_novo": "é ignorado",
    }
    pedido = ler_pedido(exemplo)
    assert pedido.nome_arquivo == "Relatório fotográfico 03-11-2026 a 22-11-2026"
    assert (pedido.cidade, pedido.inicio, pedido.fim) == ("Embu-Guaçu – SP", "03/11/2026", "22/11/2026")
    s = pedido.servicos[0]
    assert (s.linha, s.endereco, s.data) == (5, "Rua Barão de Vila Franca, 120 — Centro", "18/11/2026")
    assert (s.fotos_antes, s.fotos_depois) == (["1AbCdEfGhIjKlMnOp", "2AbCdEfGhIjKlMnOp"], ["1XyZ_-0123456789"])
    assert s.materiais == [Material("Lâmpada LED 58W", 1, "un"), Material("Cabo de cobre PP 2 x 2,5 mm²", 2.5, "m")]
    assert pedido.saldo == [LinhaDeSaldo("Lâmpada LED 58W", "un", 0, 3, -3)]


def test_quantidade_nula_e_fotos_vazias_sao_aceitas():
    pedido = ler_pedido(corpo([servico(fotos_antes=[], fotos_depois=[""], materiais=[material(quantidade=None)])]))
    assert pedido.servicos[0].materiais[0].quantidade is None
    assert (pedido.servicos[0].fotos_antes, pedido.servicos[0].fotos_depois) == ([], [])


def test_pedido_de_antes_de_24_11_com_uma_foto_de_cada_lado():
    antigo = {k: v for k, v in servico().items() if k not in ("fotos_antes", "fotos_depois")}
    pedido = ler_pedido(corpo([{**antigo, "foto_antes": "1AbCdEfGhIjKlMnOp", "foto_depois": ""}]))
    assert (pedido.servicos[0].fotos_antes, pedido.servicos[0].fotos_depois) == (["1AbCdEfGhIjKlMnOp"], [])
    with pytest.raises(ErroPedido, match='"servicos\\[0\\].foto_antes" não é o ID'):
        ler_pedido(corpo([{**antigo, "foto_antes": "../../etc/passwd", "foto_depois": ""}]))


def test_listas_vazias_sao_aceitas():
    pedido = ler_pedido(corpo(servicos=[], saldos=[]))
    assert pedido.servicos == [] and pedido.saldo == []


def test_textos_sao_limpos():
    pedido = ler_pedido(corpo([servico(endereco="  Rua\tA,\n10  — Centro​ ", data=" 18/11/2026 ")]))
    assert pedido.servicos[0].endereco == "Rua A, 10 — Centro"
    assert pedido.servicos[0].data == "18/11/2026"


def test_acentos_viram_um_caractere_so():
    decomposto = "Lampada de sódio"  # "ó" escrito como "o" + acento
    assert limpar_texto(decomposto) == "Lampada de sódio"


@pytest.mark.parametrize(
    "corpo_errado, mensagem",
    [
        ([], "o corpo deve ser um objeto JSON"),
        (None, "o corpo deve ser um objeto JSON"),
        (corpo(nome_arquivo=""), '"nome_arquivo" está vazio'),
        (corpo(nome_arquivo="   "), '"nome_arquivo" está vazio'),
        (corpo(nome_arquivo=12), '"nome_arquivo" deve ser um texto'),
        (corpo(nome_arquivo="x" * 201), '"nome_arquivo" passa de 200 letras'),
        (corpo(cidade=None), '"cidade" deve ser um texto'),
        (corpo(periodo="03/11/2026"), '"periodo" deve ser um objeto'),
        (corpo(periodo={"inicio": "03/11/2026"}), '"periodo.fim" deve ser um texto'),
        (corpo(servicos={"linha": 2}), '"servicos" deve ser uma lista'),
        (corpo(servicos=[servico()] * 601), '"servicos" tem 601 itens; o máximo é 600'),
        (corpo(saldo=None), '"saldo" deve ser uma lista'),
        (corpo(servicos=["linha 2"]), '"servicos[0]" deve ser um objeto'),
        (corpo(servicos=[servico(linha=0)]), '"servicos[0].linha" deve ser um número inteiro'),
        (corpo(servicos=[servico(linha="5")]), '"servicos[0].linha" deve ser um número inteiro'),
        (corpo(servicos=[servico(linha=True)]), '"servicos[0].linha" deve ser um número inteiro'),
        (corpo(servicos=[servico(endereco="R" * 501)]), '"servicos[0].endereco" passa de 500 letras'),
        (corpo(servicos=[servico(fotos_antes=["../../etc/passwd"])]), '"servicos[0].fotos_antes[0]" não é o ID'),
        (corpo(servicos=[servico(fotos_depois=["1XyZ_-0123456789", "curto"])]), '"servicos[0].fotos_depois[1]" não é o ID'),
        (corpo(servicos=[servico(fotos_depois=["a" * 201])]), '"servicos[0].fotos_depois[0]" não é o ID'),
        (corpo(servicos=[servico(fotos_antes=[None])]), '"servicos[0].fotos_antes[0]" não é o ID'),
        (corpo(servicos=[servico(fotos_antes=None)]), '"servicos[0].fotos_antes" deve ser uma lista'),
        (corpo(servicos=[servico(fotos_antes=["1AbCdEfGhIjKlMnOp"] * 11)]), '"servicos[0].fotos_antes" tem 11 itens; o máximo é 10'),
        (corpo(servicos=[servico(materiais=None)]), '"servicos[0].materiais" deve ser uma lista'),
        (corpo(servicos=[servico(materiais=[material(nome="")])]), '"servicos[0].materiais[0].nome" está vazio'),
        (corpo(servicos=[servico(materiais=[material(quantidade="1,5")])]), "quantidade\" deve ser um número ou null"),
        (corpo(servicos=[servico(materiais=[material(quantidade=True)])]), "quantidade\" deve ser um número ou null"),
        (corpo(servicos=[servico(materiais=[material(quantidade=math.nan)])]), "deve ser um número ou null"),
        (corpo(servicos=[servico(materiais=[material(quantidade=math.inf)])]), "deve ser um número ou null"),
        (corpo(servicos=[servico(materiais=[material(quantidade=2e9)])]), "deve ser um número ou null"),
        (corpo(servicos=[servico(materiais=[{"nome": "Fita", "unidade": "rl"}])]), "deve ser um número ou null"),
        (corpo(servicos=[servico(materiais=[material(unidade="x" * 21)])]), '"servicos[0].materiais[0].unidade" passa de 20'),
        (corpo(saldos=[{**saldo(), "disponibilizado": None}]), '"saldo[0].disponibilizado" deve ser um número.'),
        (corpo(saldos=[{**saldo(), "saldo": "−3"}]), '"saldo[0].saldo" deve ser um número.'),
        (corpo(saldos=[saldo(material_="")]), '"saldo[0].material" está vazio'),
    ],
)
def test_pedido_fora_do_contrato(corpo_errado, mensagem):
    with pytest.raises(ErroPedido) as erro:
        ler_pedido(corpo_errado)
    assert str(erro.value).startswith("Pedido inválido: ")
    assert mensagem in str(erro.value)


def test_quantidade_ausente_nao_vale_como_nula():
    # null precisa vir escrito: um material sem o campo "quantidade" é um erro de quem montou o pedido.
    with pytest.raises(ErroPedido):
        ler_pedido(corpo([servico(materiais=[{"nome": "Lâmpada LED 58W", "unidade": "un"}])]))


def test_seiscentos_servicos_passam():
    assert len(ler_pedido(corpo([servico(linha=n) for n in range(2, 602)])).servicos) == 600
